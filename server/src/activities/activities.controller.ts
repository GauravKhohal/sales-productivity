import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Db } from '../db.js';
import { AuthUser, CurrentUser, Roles, clientIp } from '../common/security.js';
import { AuditService, ScopeService, normPhone } from '../common/services.js';
import { AiService } from '../ai/ai.service.js';
import { AnomalyService } from '../anomalies/anomaly.service.js';

@Controller('activities')
export class ActivitiesController {
  constructor(private db: Db, private scope: ScopeService, private audit: AuditService, private ai: AiService, private anomalies: AnomalyService) {}

  private async filter(u: AuthUser, q: Record<string, string>, alias: string, dateCol: string) {
    const ids = await this.scope.visibleUserIds(u);
    const params: unknown[] = [u.orgId];
    const where = [`${alias}.org_id = $1`];
    if (ids) { params.push(ids); where.push(`${alias}.user_id = ANY($${params.length})`); }
    if (q.userId) { params.push(Number(q.userId)); where.push(`${alias}.user_id = $${params.length}`); }
    if (q.leadId) { params.push(Number(q.leadId)); where.push(`${alias}.lead_id = $${params.length}`); }
    if (q.from) { params.push(q.from); where.push(`${alias}.${dateCol} >= $${params.length}::date`); }
    if (q.to) { params.push(q.to); where.push(`${alias}.${dateCol} < $${params.length}::date + 1`); }
    return { where: where.join(' AND '), params };
  }

  /** Lead the activity is attached to must be in the caller's scope; returns the lead owner. */
  private async leadOwner(u: AuthUser, leadId?: number | string | null) {
    if (!leadId) return u.id;
    const lead = await this.scope.assertLeadAccess(u, Number(leadId));
    return lead.assigned_to;
  }

  // ---------------- Calls ----------------
  @Get('calls')
  async calls(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filter(u, q, 'c', 'started_at');
    return this.db.query(
      `SELECT c.*, u.name AS user_name, l.code AS lead_code, l.customer_name FROM calls c JOIN users u ON u.id = c.user_id LEFT JOIN leads l ON l.id = c.lead_id
        WHERE ${f.where} ORDER BY c.started_at DESC LIMIT 300`, f.params);
  }

  @Post('calls')
  @Roles('sales_rep', 'sales_manager')
  async logCall(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (!['connected', 'unanswered', 'busy', 'failed'].includes(b.status)) throw new BadRequestException('Invalid call status');
    const owner = await this.leadOwner(u, b.lead_id);
    const row = await this.db.one(
      `INSERT INTO calls(org_id, user_id, lead_id, direction, phone_number, phone_norm, started_at, duration_sec, status, source, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'manual',$10) RETURNING *`,
      [u.orgId, owner, b.lead_id || null, b.direction || 'outbound', b.phone_number || null, normPhone(b.phone_number), b.started_at || new Date().toISOString(),
        b.status === 'connected' ? Number(b.duration_sec) || 0 : 0, b.status, b.notes || null]);
    await this.audit.log(u.orgId, u.id, 'call.logged', 'call', row.id, { source: 'manual', lead_id: b.lead_id }, clientIp(req));
    if (b.lead_id) await this.ai.verify(Number(b.lead_id), u.id);
    return row;
  }

  // ---------------- Meetings ----------------
  @Get('meetings')
  async meetings(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filter(u, q, 'm', 'scheduled_at');
    return this.db.query(
      `SELECT m.*, u.name AS user_name, l.code AS lead_code, l.customer_name,
              EXISTS (SELECT 1 FROM check_ins c WHERE c.meeting_id = m.id) AS checked_in
         FROM meetings m JOIN users u ON u.id = m.user_id LEFT JOIN leads l ON l.id = m.lead_id
        WHERE ${f.where} ORDER BY m.scheduled_at DESC LIMIT 300`, f.params);
  }

  @Post('meetings')
  @Roles('sales_rep', 'sales_manager')
  async createMeeting(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (!b.title || !b.scheduled_at) throw new BadRequestException('Title and time are required');
    const owner = await this.leadOwner(u, b.lead_id);
    const row = await this.db.one(
      `INSERT INTO meetings(org_id, user_id, lead_id, title, mode, scheduled_at, location, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [u.orgId, owner, b.lead_id || null, b.title, b.mode || 'video', b.scheduled_at, b.location || null, b.notes || null]);
    await this.audit.log(u.orgId, u.id, 'meeting.scheduled', 'meeting', row.id, { lead_id: b.lead_id }, clientIp(req));
    if (b.lead_id) {
      await this.db.query(`UPDATE leads SET status = 'meeting_scheduled', updated_at = now() WHERE id = $1 AND status IN ('qualified')`, [b.lead_id]);
      await this.ai.verify(Number(b.lead_id), u.id);
    }
    return row;
  }

  @Patch('meetings/:id')
  @Roles('sales_rep', 'sales_manager')
  async updateMeeting(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req: Request) {
    const m = await this.db.one('SELECT * FROM meetings WHERE id = $1 AND org_id = $2', [id, u.orgId]);
    if (!m) throw new NotFoundException();
    await this.scope.assertUserAccess(u, m.user_id);
    if (b.status && !['scheduled', 'conducted', 'cancelled', 'no_show'].includes(b.status)) throw new BadRequestException('Invalid status');
    if (b.status === 'conducted' && new Date(m.scheduled_at) > new Date(Date.now() + 3600e3)) throw new BadRequestException('A meeting cannot be conducted before its scheduled time');
    // Client confirmation must come with a method (email reply, calendar accept, OTP...) so it can be audited.
    if (b.client_confirmed && !b.confirmation_method && !m.confirmation_method) throw new BadRequestException('Specify how the client confirmed attendance');
    await this.db.query(
      `UPDATE meetings SET status = coalesce($1, status), client_confirmed = coalesce($2, client_confirmed),
              confirmation_method = coalesce($3, confirmation_method), notes = coalesce($4, notes) WHERE id = $5`,
      [b.status ?? null, b.client_confirmed ?? null, b.confirmation_method ?? null, b.notes ?? null, id]);
    await this.audit.log(u.orgId, u.id, 'meeting.updated', 'meeting', id, { status: b.status, client_confirmed: b.client_confirmed }, clientIp(req));
    if (m.lead_id) await this.ai.verify(m.lead_id, u.id);
    if (b.status === 'conducted') await this.anomalies.runForUser(u.orgId, m.user_id);
    return this.db.one('SELECT * FROM meetings WHERE id = $1', [id]);
  }

  // ---------------- Check-ins ----------------
  @Post('check-ins')
  @Roles('sales_rep')
  async checkIn(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (b.meeting_id) {
      const m = await this.db.one('SELECT user_id FROM meetings WHERE id = $1', [b.meeting_id]);
      if (!m || m.user_id !== u.id) throw new BadRequestException('Meeting not found');
    }
    const row = await this.db.one(
      `INSERT INTO check_ins(org_id, user_id, lead_id, meeting_id, place, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [u.orgId, u.id, b.lead_id || null, b.meeting_id || null, b.place || null, b.lat ?? null, b.lng ?? null]);
    await this.audit.log(u.orgId, u.id, 'checkin.created', 'check_in', row.id, { meeting_id: b.meeting_id }, clientIp(req));
    return row;
  }

  // ---------------- Follow-ups ----------------
  @Get('follow-ups')
  async followUps(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filter(u, q, 'f', 'due_at');
    const open = q.open === 'true' ? ' AND f.completed_at IS NULL' : '';
    return this.db.query(
      `SELECT f.*, u.name AS user_name, l.code AS lead_code, l.customer_name, (f.completed_at IS NULL AND f.due_at < now()) AS overdue
         FROM follow_ups f JOIN users u ON u.id = f.user_id JOIN leads l ON l.id = f.lead_id
        WHERE ${f.where}${open} ORDER BY f.completed_at NULLS FIRST, f.due_at LIMIT 300`, f.params);
  }

  @Post('follow-ups')
  @Roles('sales_rep', 'sales_manager')
  async createFollowUp(@CurrentUser() u: AuthUser, @Body() b: any) {
    if (!b.lead_id || !b.due_at) throw new BadRequestException('lead_id and due_at are required');
    const owner = await this.leadOwner(u, b.lead_id);
    const row = await this.db.one(`INSERT INTO follow_ups(org_id, lead_id, user_id, type, due_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [u.orgId, b.lead_id, owner, b.type || 'call', b.due_at]);
    await this.db.query('UPDATE leads SET next_follow_up_date = $1::timestamptz::date WHERE id = $2', [b.due_at, b.lead_id]);
    return row;
  }

  @Post('follow-ups/:id/complete')
  @Roles('sales_rep', 'sales_manager')
  @HttpCode(200)
  async completeFollowUp(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: { outcome?: string }, @Req() req: Request) {
    const f = await this.db.one('SELECT * FROM follow_ups WHERE id = $1 AND org_id = $2', [id, u.orgId]);
    if (!f) throw new NotFoundException();
    await this.scope.assertUserAccess(u, f.user_id);
    await this.db.query('UPDATE follow_ups SET completed_at = now(), outcome = $1 WHERE id = $2', [b.outcome ?? null, id]);
    await this.audit.log(u.orgId, u.id, 'followup.completed', 'follow_up', id, {}, clientIp(req));
    return { ok: true };
  }

  // ---------------- Daily reports ----------------
  @Get('daily-reports')
  async reports(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filter(u, q, 'r', 'report_date');
    return this.db.query(
      `SELECT r.*, u.name AS user_name,
              (SELECT count(*)::int FROM calls c WHERE c.user_id = r.user_id AND c.started_at::date = r.report_date) AS calls_logged,
              (SELECT count(*)::int FROM meetings m WHERE m.user_id = r.user_id AND m.status = 'conducted' AND m.scheduled_at::date = r.report_date) AS meetings_logged,
              (SELECT count(*)::int FROM leads l WHERE l.assigned_to = r.user_id AND l.created_at::date = r.report_date) AS leads_logged
         FROM daily_reports r JOIN users u ON u.id = r.user_id WHERE ${f.where} ORDER BY r.report_date DESC, u.name LIMIT 300`, f.params);
  }

  @Post('daily-reports')
  @Roles('sales_rep')
  async submitReport(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    const date = b.report_date || new Date().toISOString().slice(0, 10);
    if (new Date(date) > new Date()) throw new BadRequestException('Cannot report on a future date');
    const row = await this.db.one(
      `INSERT INTO daily_reports(org_id, user_id, report_date, calls_claimed, meetings_claimed, leads_claimed, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, report_date) DO UPDATE SET calls_claimed = EXCLUDED.calls_claimed, meetings_claimed = EXCLUDED.meetings_claimed,
         leads_claimed = EXCLUDED.leads_claimed, summary = EXCLUDED.summary, submitted_at = now()
       RETURNING *`,
      [u.orgId, u.id, date, Number(b.calls_claimed) || 0, Number(b.meetings_claimed) || 0, Number(b.leads_claimed) || 0, b.summary || null]);
    await this.audit.log(u.orgId, u.id, 'daily_report.submitted', 'daily_report', row.id, { date }, clientIp(req));
    await this.anomalies.runForUser(u.orgId, u.id);
    return row;
  }

  /** Unified activity feed for the activity page. */
  @Get('feed')
  async feed(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const ids = await this.scope.visibleUserIds(u);
    const params: unknown[] = [u.orgId, ids ?? null];
    return this.db.query(
      `SELECT * FROM (
         SELECT 'call' AS kind, c.id, c.user_id, c.lead_id, c.started_at AS at, c.status || ' · ' || (c.duration_sec/60) || ' min' AS detail FROM calls c WHERE c.org_id = $1
         UNION ALL SELECT 'meeting', m.id, m.user_id, m.lead_id, m.scheduled_at, m.title || ' · ' || m.status FROM meetings m WHERE m.org_id = $1
         UNION ALL SELECT 'lead', l.id, l.assigned_to, l.id, l.created_at, l.code || ' created · ' || l.customer_name FROM leads l WHERE l.org_id = $1
         UNION ALL SELECT 'conversation', v.id, v.user_id, v.lead_id, v.occurred_at, v.source FROM conversations v WHERE v.org_id = $1
       ) x JOIN users u ON u.id = x.user_id LEFT JOIN leads l ON l.id = x.lead_id
       WHERE ($2::int[] IS NULL OR x.user_id = ANY($2)) AND x.at <= now() ${q.userId ? `AND x.user_id = ${Number(q.userId)}` : ''}
       ORDER BY x.at DESC LIMIT 100`.replace('SELECT * FROM', 'SELECT x.*, u.name AS user_name, l.code AS lead_code FROM'), params);
  }
}
