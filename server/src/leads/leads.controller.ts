import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Db } from '../db.js';
import { AuthUser, CurrentUser, Roles, clientIp } from '../common/security.js';
import { AuditService, LEAD_STATUSES, LeadStatus, ScopeService, normEmail, normPhone } from '../common/services.js';
import { AiService, SettingsService } from '../ai/ai.service.js';
import { AnomalyService } from '../anomalies/anomaly.service.js';

const EDITABLE = ['customer_name', 'company', 'contact_number', 'email', 'lead_source', 'product_interest', 'requirements', 'budget',
  'deal_value', 'revenue', 'expected_closure_date', 'next_follow_up_date', 'status', 'lost_reason'] as const;
const VERIFY_FIELDS = new Set(['contact_number', 'email', 'product_interest', 'requirements', 'budget', 'status', 'customer_name', 'company']);

@Controller('leads')
export class LeadsController {
  constructor(private db: Db, private scope: ScopeService, private audit: AuditService, private ai: AiService, private settings: SettingsService, private anomalies: AnomalyService) {}

  @Get('meta')
  async meta(@CurrentUser() u: AuthUser) {
    const s = await this.settings.get(u.orgId);
    const ids = await this.scope.visibleUserIds(u);
    const reps = await this.db.query(
      `SELECT u.id, u.name, t.name AS team FROM users u LEFT JOIN teams t ON t.id = u.team_id
        WHERE u.org_id = $1 AND u.role = 'sales_rep' AND u.active ${ids ? 'AND u.id = ANY($2)' : ''} ORDER BY u.name`,
      ids ? [u.orgId, ids] : [u.orgId]);
    return { statuses: LEAD_STATUSES, sources: s.leadSources, products: s.products, reps };
  }

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const where: string[] = ['l.org_id = $1'];
    const params: unknown[] = [u.orgId];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const ids = await this.scope.visibleUserIds(u);
    if (ids) where.push(`l.assigned_to = ANY(${p(ids)})`);
    if (q.status) where.push(`l.status = ANY(${p(q.status.split(','))}::text[])`); // one status or a comma-separated list
    if (q.assignedTo) where.push(`l.assigned_to = ${p(Number(q.assignedTo))}`);
    if (q.source) where.push(`l.lead_source = ${p(q.source)}`);
    if (q.classification) where.push(`l.verification_class = ${p(q.classification)}`);
    if (q.reviewStatus) where.push(`l.review_status = ${p(q.reviewStatus)}`);
    if (q.teamId) where.push(`au.team_id = ${p(Number(q.teamId))}`);
    if (q.from) where.push(`l.created_at >= ${p(q.from)}::date`);
    if (q.to) where.push(`l.created_at < ${p(q.to)}::date + 1`);
    if (q.q) where.push(`(l.customer_name ILIKE ${p('%' + q.q + '%')} OR l.company ILIKE $${params.length} OR l.code ILIKE $${params.length} OR l.contact_number ILIKE $${params.length})`);
    const sortCols: Record<string, string> = { created: 'l.created_at', score: 'l.verification_score', value: 'l.deal_value', followup: 'l.next_follow_up_date' };
    const sort = sortCols[q.sort ?? 'created'] ?? 'l.created_at';
    const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
    const pageSize = Math.min(100, Number(q.pageSize) || 25);
    const page = Math.max(1, Number(q.page) || 1);
    const w = where.join(' AND ');
    const total = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM leads l JOIN users au ON au.id = l.assigned_to WHERE ${w}`, params);
    const rows = await this.db.query(
      `SELECT l.id, l.code, l.customer_name, l.company, l.lead_source, l.product_interest, l.status, l.deal_value, l.budget,
              l.verification_score, l.verification_class, l.review_status, l.next_follow_up_date, l.created_at, l.expected_closure_date,
              au.name AS assigned_name, l.assigned_to
         FROM leads l JOIN users au ON au.id = l.assigned_to
        WHERE ${w} ORDER BY ${sort} ${dir} NULLS LAST, l.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
    return { rows, total: total?.n ?? 0, page, pageSize };
  }

  @Post()
  @Roles('sales_rep', 'sales_manager')
  async create(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (!b.customer_name?.trim()) throw new BadRequestException('Customer name is required');
    if (!b.lead_source) throw new BadRequestException('Lead source is required');
    if (!b.contact_number && !b.email) throw new BadRequestException('A contact number or email is required');
    const assignedTo = u.role === 'sales_rep' ? u.id : Number(b.assigned_to || u.id);
    await this.scope.assertUserAccess(u, assignedTo);
    const next = await this.db.one<{ n: number }>(`SELECT coalesce(max(substring(code from 4)::int), 1000) + 1 AS n FROM leads`);
    const lead = await this.db.one(
      `INSERT INTO leads(code, org_id, customer_name, company, contact_number, contact_norm, email, email_norm, lead_source, assigned_to, created_by,
                         product_interest, requirements, budget, deal_value, expected_closure_date, next_follow_up_date, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'new') RETURNING *`,
      [`LD-${next!.n}`, u.orgId, b.customer_name.trim(), b.company || null, b.contact_number || null, normPhone(b.contact_number), b.email || null,
        normEmail(b.email), b.lead_source, assignedTo, u.id, b.product_interest || null, b.requirements || null, num(b.budget), num(b.deal_value),
        b.expected_closure_date || null, b.next_follow_up_date || null]);
    await this.db.query(`INSERT INTO lead_changes(lead_id, user_id, field, new_value) VALUES ($1,$2,'created',$3)`, [lead.id, u.id, lead.code]);
    await this.audit.log(u.orgId, u.id, 'lead.created', 'lead', lead.id, { code: lead.code, assigned_to: assignedTo }, clientIp(req));
    if (b.next_follow_up_date) {
      await this.db.query(`INSERT INTO follow_ups(org_id, lead_id, user_id, type, due_at) VALUES ($1,$2,$3,'call',$4)`, [u.orgId, lead.id, assignedTo, b.next_follow_up_date]);
    }
    const verification = await this.ai.verify(lead.id, u.id);
    await this.anomalies.runForUser(u.orgId, assignedTo);
    return { ...lead, verification_score: verification.score, verification_class: verification.classification, verification };
  }

  @Get(':id')
  async get(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.scope.assertLeadAccess(u, id);
    const lead = await this.db.one(
      `SELECT l.*, au.name AS assigned_name, cu.name AS created_by_name, d.code AS duplicate_of_code
         FROM leads l JOIN users au ON au.id = l.assigned_to JOIN users cu ON cu.id = l.created_by LEFT JOIN leads d ON d.id = l.duplicate_of
        WHERE l.id = $1`, [id]);
    const [verifications, calls, meetings, followUps, conversations, changes, reviews] = await Promise.all([
      this.db.query('SELECT * FROM lead_verifications WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 10', [id]),
      this.db.query('SELECT * FROM calls WHERE lead_id = $1 ORDER BY started_at DESC', [id]),
      this.db.query('SELECT * FROM meetings WHERE lead_id = $1 ORDER BY scheduled_at DESC', [id]),
      this.db.query('SELECT * FROM follow_ups WHERE lead_id = $1 ORDER BY due_at DESC', [id]),
      this.db.query(`SELECT id, source, occurred_at, duration_sec, consent_status, quality_score, summary, transcript_status,
                            (audio_object_key IS NOT NULL AND audio_deleted_at IS NULL) AS has_audio
                       FROM conversations WHERE lead_id = $1 ORDER BY occurred_at DESC`, [id]),
      this.db.query(`SELECT c.*, u.name AS user_name FROM lead_changes c LEFT JOIN users u ON u.id = c.user_id WHERE lead_id = $1 ORDER BY changed_at DESC LIMIT 100`, [id]),
      this.db.query(`SELECT r.*, du.name AS decided_by_name FROM review_items r LEFT JOIN users du ON du.id = r.decided_by WHERE r.lead_id = $1 ORDER BY r.created_at DESC`, [id]),
    ]);
    return { lead, verification: verifications[0] ?? null, verifications, calls, meetings, followUps, conversations, changes, reviews };
  }

  @Patch(':id')
  @Roles('sales_rep', 'sales_manager')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req: Request) {
    await this.scope.assertLeadAccess(u, id);
    const lead = await this.db.one('SELECT * FROM leads WHERE id = $1', [id]);
    if (!lead) throw new NotFoundException();
    const changes: [string, unknown, unknown][] = [];
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };

    for (const f of EDITABLE) {
      if (!(f in b)) continue;
      let v = b[f] === '' ? null : b[f];
      if (['budget', 'deal_value', 'revenue'].includes(f)) v = num(v);
      if (String(v ?? '') === String(lead[f] ?? '')) continue;
      if (f === 'status') this.checkTransition(u, lead, v as LeadStatus, { ...lead, ...b });
      set(f, v);
      changes.push([f, lead[f], v]);
      if (f === 'contact_number') set('contact_norm', normPhone(v as string));
      if (f === 'email') set('email_norm', normEmail(v as string));
      if (f === 'status' && v === 'qualified' && !lead.qualified_at) set('qualified_at', new Date().toISOString());
      if (f === 'status' && (v === 'won' || v === 'lost')) set('closed_at', new Date().toISOString());
    }
    if ('manager_comments' in b) {
      if (u.role !== 'sales_manager') throw new ForbiddenException('Only managers can add manager comments');
      if (b.manager_comments !== lead.manager_comments) { set('manager_comments', b.manager_comments); changes.push(['manager_comments', lead.manager_comments, b.manager_comments]); }
    }
    if ('assigned_to' in b && Number(b.assigned_to) !== lead.assigned_to) {
      if (u.role !== 'sales_manager') throw new ForbiddenException('Only managers can reassign leads');
      await this.scope.assertUserAccess(u, Number(b.assigned_to));
      set('assigned_to', Number(b.assigned_to)); changes.push(['assigned_to', lead.assigned_to, Number(b.assigned_to)]);
    }
    if (!sets.length) return { lead, changed: [] };
    sets.push('updated_at = now()');
    params.push(id);
    await this.db.query(`UPDATE leads SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    for (const [field, o, n] of changes) {
      await this.db.query('INSERT INTO lead_changes(lead_id, user_id, field, old_value, new_value) VALUES ($1,$2,$3,$4,$5)', [id, u.id, field, o == null ? null : String(o), n == null ? null : String(n)]);
    }
    await this.audit.log(u.orgId, u.id, 'lead.updated', 'lead', id, { fields: changes.map((c) => c[0]) }, clientIp(req));
    if (changes.some((c) => VERIFY_FIELDS.has(c[0]))) await this.ai.verify(id, u.id);
    if (changes.some((c) => c[0] === 'status')) await this.anomalies.runForUser(u.orgId, lead.assigned_to);
    return { lead: await this.db.one('SELECT * FROM leads WHERE id = $1', [id]), changed: changes.map((c) => c[0]) };
  }

  @Post(':id/verify')
  async reverify(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.scope.assertLeadAccess(u, id);
    return this.ai.verify(id, u.id);
  }

  /** Lifecycle: New → Contacted → Qualified → Meeting Scheduled → Proposal → Negotiation → Won/Lost. */
  private checkTransition(u: AuthUser, lead: any, to: LeadStatus, merged: any) {
    if (!LEAD_STATUSES.includes(to)) throw new BadRequestException(`Unknown status ${to}`);
    const from = lead.status as LeadStatus;
    const fi = LEAD_STATUSES.indexOf(from); const ti = LEAD_STATUSES.indexOf(to);
    if ((from === 'won' || from === 'lost') && u.role !== 'sales_manager') throw new BadRequestException('Closed leads can only be reopened by a manager');
    const ok = to === 'lost' || ti === fi + 1 || (from === 'negotiation' && to === 'won') || u.role === 'sales_manager';
    if (!ok) throw new BadRequestException(`Cannot move from ${from} to ${to}; follow the lifecycle one stage at a time`);
    if (ti >= LEAD_STATUSES.indexOf('qualified') && to !== 'lost' && !String(merged.requirements ?? '').trim())
      throw new BadRequestException('Document the customer requirement before qualifying this lead');
    if (to === 'won' && !num(merged.revenue)) throw new BadRequestException('Enter the revenue amount to mark the lead as won');
    if (to === 'lost' && !String(merged.lost_reason ?? '').trim()) throw new BadRequestException('Enter a lost reason');
  }
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
