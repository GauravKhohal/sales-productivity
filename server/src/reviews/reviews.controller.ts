import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Db } from '../db.js';
import { AuthUser, CurrentUser, Roles, clientIp } from '../common/security.js';
import { AlertService, AuditService, ScopeService } from '../common/services.js';

const DECISIONS: Record<string, string> = { approve: 'approved', reject: 'rejected', clarify: 'clarification_requested', escalate: 'escalated' };

@Controller('reviews')
export class ReviewsController {
  constructor(private db: Db, private scope: ScopeService, private audit: AuditService, private alerts: AlertService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    if (u.role === 'super_admin') throw new ForbiddenException('Review content is restricted to managers and auditors');
    const ids = await this.scope.visibleUserIds(u);
    const params: unknown[] = [u.orgId];
    const where = ['r.org_id = $1'];
    if (ids) { params.push(ids); where.push(`r.subject_user_id = ANY($${params.length})`); }
    if (q.status === 'open') where.push(`r.status IN ('pending','clarification_requested','escalated')`);
    else if (q.status) { params.push(q.status); where.push(`r.status = $${params.length}`); }
    if (q.priority) { params.push(q.priority); where.push(`r.priority = $${params.length}`); }
    if (q.userId) { params.push(Number(q.userId)); where.push(`r.subject_user_id = $${params.length}`); }
    return this.db.query(
      `SELECT r.*, l.code AS lead_code, l.customer_name, l.company, l.verification_score, l.verification_class,
              su.name AS subject_name, du.name AS decided_by_name, a.type AS anomaly_type, a.evidence AS anomaly_evidence
         FROM review_items r LEFT JOIN leads l ON l.id = r.lead_id LEFT JOIN users su ON su.id = r.subject_user_id
         LEFT JOIN users du ON du.id = r.decided_by LEFT JOIN anomalies a ON a.id = r.anomaly_id
        WHERE ${where.join(' AND ')}
        ORDER BY CASE r.status WHEN 'escalated' THEN 0 WHEN 'pending' THEN 1 WHEN 'clarification_requested' THEN 2 ELSE 3 END,
                 CASE r.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, r.created_at DESC
        LIMIT 300`, params);
  }

  /** Side-by-side evidence: what the salesperson submitted vs. what the conversation shows. */
  @Get(':id')
  async get(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const item = await this.load(u, id);
    const anomaly = item.anomaly_id ? await this.db.one('SELECT * FROM anomalies WHERE id = $1', [item.anomaly_id]) : null;
    const notes = await this.db.query(`SELECT n.*, us.name AS user_name, us.role FROM review_notes n JOIN users us ON us.id = n.user_id WHERE review_item_id = $1 ORDER BY created_at`, [id]);
    let lead = null, verification = null, conversations: any[] = [], calls: any[] = [], meetings: any[] = [], changes: any[] = [];
    if (item.lead_id) {
      lead = await this.db.one(`SELECT l.*, au.name AS assigned_name FROM leads l JOIN users au ON au.id = l.assigned_to WHERE l.id = $1`, [item.lead_id]);
      verification = await this.db.one('SELECT * FROM lead_verifications WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 1', [item.lead_id]);
      calls = await this.db.query('SELECT * FROM calls WHERE lead_id = $1 ORDER BY started_at DESC', [item.lead_id]);
      meetings = await this.db.query(`SELECT m.*, EXISTS(SELECT 1 FROM check_ins c WHERE c.meeting_id = m.id) AS checked_in FROM meetings m WHERE lead_id = $1 ORDER BY scheduled_at DESC`, [item.lead_id]);
      changes = await this.db.query(`SELECT c.*, us.name AS user_name FROM lead_changes c LEFT JOIN users us ON us.id = c.user_id WHERE lead_id = $1 ORDER BY changed_at DESC LIMIT 50`, [item.lead_id]);
      if (u.role !== 'sales_rep') {
        conversations = await this.db.query(
          `SELECT id, source, occurred_at, duration_sec, consent_status, consent_method, analysis, summary, quality_score,
                  (audio_object_key IS NOT NULL AND audio_deleted_at IS NULL) AS has_audio FROM conversations WHERE lead_id = $1 ORDER BY occurred_at`, [item.lead_id]);
        for (const c of conversations) {
          c.segments = await this.db.query('SELECT seq, speaker_role, speaker_name, start_sec, end_sec, text FROM transcript_segments WHERE conversation_id = $1 ORDER BY seq', [c.id]);
          await this.db.query(`INSERT INTO access_logs(org_id, user_id, resource_type, resource_id, action, ip) VALUES ($1,$2,'conversation',$3,'view_transcript',$4)`, [u.orgId, u.id, c.id, clientIp(req)]);
        }
      }
    }
    const history = item.subject_user_id ? await this.db.one(
      `SELECT count(*) FILTER (WHERE status = 'rejected')::int AS rejected, count(*) FILTER (WHERE status = 'approved')::int AS approved,
              count(*)::int AS total FROM review_items WHERE subject_user_id = $1 AND id <> $2`, [item.subject_user_id, id]) : null;
    return { item, anomaly, notes, lead, verification, conversations, calls, meetings, changes, subjectHistory: history };
  }

  @Post(':id/decision')
  @Roles('sales_manager', 'auditor')
  @HttpCode(200)
  async decide(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: { decision: string; note: string }, @Req() req: Request) {
    const item = await this.load(u, id);
    const status = DECISIONS[b.decision];
    if (!status) throw new BadRequestException('decision must be approve, reject, clarify or escalate');
    if (!b.note?.trim()) throw new BadRequestException('A review note is required for every decision');
    if (['approved', 'rejected'].includes(item.status)) throw new BadRequestException('This item is already closed');
    if (item.status === 'escalated' && u.role !== 'auditor' && b.decision !== 'clarify') throw new ForbiddenException('Escalated items are decided by an auditor');
    if (item.subject_user_id === u.id) throw new ForbiddenException('You cannot review your own activity');

    const final = ['approved', 'rejected'].includes(status);
    await this.db.query(`UPDATE review_items SET status = $1, decided_at = CASE WHEN $2 THEN now() ELSE decided_at END, decided_by = CASE WHEN $2 THEN $3 ELSE decided_by END WHERE id = $4`,
      [status, final, u.id, id]);
    await this.db.query('INSERT INTO review_notes(review_item_id, user_id, decision, note) VALUES ($1,$2,$3,$4)', [id, u.id, status, b.note.trim()]);
    if (item.lead_id) {
      await this.db.query('UPDATE leads SET review_status = $1 WHERE id = $2', [status, item.lead_id]);
      await this.db.query(`INSERT INTO lead_changes(lead_id, user_id, field, old_value, new_value) VALUES ($1,$2,'review_status',$3,$4)`, [item.lead_id, u.id, item.status, status]);
    }
    if (item.anomaly_id && final) await this.db.query(`UPDATE anomalies SET status = $1 WHERE id = $2`, [status === 'approved' ? 'dismissed' : 'resolved', item.anomaly_id]);
    await this.audit.log(u.orgId, u.id, `review.${b.decision}`, 'review_item', id, { lead_id: item.lead_id, from: item.status, to: status, note: b.note.trim() }, clientIp(req));

    const label = item.lead_code ?? `Review #${id}`;
    if (status === 'clarification_requested' && item.subject_user_id) {
      await this.alerts.notify(u.orgId, [item.subject_user_id], { type: 'clarification_requested', severity: 'medium', title: `${label}: clarification requested`, body: b.note, entityType: 'review_item', entityId: id });
    } else if (status === 'escalated') {
      const auditors = await this.db.query<{ id: number }>(`SELECT id FROM users WHERE org_id = $1 AND role = 'auditor' AND active`, [u.orgId]);
      await this.alerts.notify(u.orgId, auditors.map((a) => a.id), { type: 'escalation', severity: 'high', title: `${label} escalated by ${u.name}`, body: b.note, entityType: 'review_item', entityId: id });
    } else if (item.subject_user_id) {
      await this.alerts.notify(u.orgId, [item.subject_user_id], { type: 'review_decided', severity: 'low', title: `${label}: ${status}`, body: b.note, entityType: 'review_item', entityId: id });
    }
    return { ok: true, status };
  }

  /** Salesperson answers a clarification request; item goes back to the reviewer. */
  @Post(':id/respond')
  @Roles('sales_rep')
  @HttpCode(200)
  async respond(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: { response: string }, @Req() req: Request) {
    const item = await this.load(u, id);
    if (item.subject_user_id !== u.id) throw new ForbiddenException();
    if (item.status !== 'clarification_requested') throw new BadRequestException('No clarification was requested');
    if (!b.response?.trim()) throw new BadRequestException('Response is required');
    await this.db.query(`UPDATE review_items SET status = 'pending', clarification_response = $1 WHERE id = $2`, [b.response.trim(), id]);
    await this.db.query('INSERT INTO review_notes(review_item_id, user_id, decision, note) VALUES ($1,$2,$3,$4)', [id, u.id, 'clarification_response', b.response.trim()]);
    if (item.lead_id) await this.db.query(`UPDATE leads SET review_status = 'pending' WHERE id = $1`, [item.lead_id]);
    await this.audit.log(u.orgId, u.id, 'review.clarification_response', 'review_item', id, {}, clientIp(req));
    const mgrs = await this.scope.reviewersFor(u.id);
    await this.alerts.notify(u.orgId, mgrs, { type: 'clarification_received', severity: 'medium', title: `${item.lead_code ?? 'Review'}: ${u.name} responded`, body: b.response, entityType: 'review_item', entityId: id });
    return { ok: true };
  }

  @Post(':id/notes')
  @Roles('sales_manager', 'auditor')
  async note(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: { note: string }, @Req() req: Request) {
    await this.load(u, id);
    if (!b.note?.trim()) throw new BadRequestException('Note is required');
    await this.db.query('INSERT INTO review_notes(review_item_id, user_id, note) VALUES ($1,$2,$3)', [id, u.id, b.note.trim()]);
    await this.audit.log(u.orgId, u.id, 'review.note_added', 'review_item', id, {}, clientIp(req));
    return { ok: true };
  }

  /** Repeated discrepancies per salesperson (for the review dashboard). */
  @Get('stats/discrepancies')
  @Roles('sales_manager', 'auditor')
  async discrepancies(@CurrentUser() u: AuthUser) {
    const ids = await this.scope.visibleUserIds(u);
    return this.db.query(
      `SELECT su.id, su.name, count(*)::int AS total,
              count(*) FILTER (WHERE r.status IN ('pending','clarification_requested','escalated'))::int AS open,
              count(*) FILTER (WHERE r.status = 'rejected')::int AS rejected,
              count(*) FILTER (WHERE r.status = 'approved')::int AS approved
         FROM review_items r JOIN users su ON su.id = r.subject_user_id
        WHERE r.org_id = $1 AND ($2::int[] IS NULL OR r.subject_user_id = ANY($2))
        GROUP BY su.id, su.name ORDER BY rejected DESC, open DESC`, [u.orgId, ids]);
  }

  private async load(u: AuthUser, id: number) {
    if (u.role === 'super_admin') throw new ForbiddenException('Review content is restricted to managers and auditors');
    const item = await this.db.one(`SELECT r.*, l.code AS lead_code FROM review_items r LEFT JOIN leads l ON l.id = r.lead_id WHERE r.id = $1 AND r.org_id = $2`, [id, u.orgId]);
    if (!item) throw new NotFoundException('Review item not found');
    if (item.subject_user_id) await this.scope.assertUserAccess(u, item.subject_user_id);
    return item;
  }
}
