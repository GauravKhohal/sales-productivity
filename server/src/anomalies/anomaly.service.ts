import { Injectable } from '@nestjs/common';
import { Db } from '../db.js';
import { AlertService, AuditService, ScopeService } from '../common/services.js';

interface Detected {
  type: string;
  key: string;
  userId: number;
  leadId?: number | null;
  severity: 'low' | 'medium' | 'high';
  confidence: number;
  title: string;
  evidence: Record<string, unknown>;
  review: boolean;   // route to manager review queue
  notifyRep?: boolean;
}

/**
 * Detects reporting patterns that deserve a human look. Wording is deliberately
 * neutral: these are review prompts with evidence and a confidence level, never
 * conclusions about an employee's honesty.
 */
@Injectable()
export class AnomalyService {
  constructor(private db: Db, private alerts: AlertService, private scope: ScopeService, private audit: AuditService) {}

  async runAll(orgId: number) {
    const users = await this.db.query<{ id: number }>(`SELECT id FROM users WHERE org_id = $1 AND role = 'sales_rep' AND active`, [orgId]);
    let created = 0;
    for (const u of users) created += await this.runForUser(orgId, u.id);
    return { created, usersScanned: users.length };
  }

  async runForUser(orgId: number, userId: number): Promise<number> {
    const found = (await Promise.all([
      this.leadsWithoutInteractions(userId), this.repeatedCustomer(userId), this.uncorroboratedMeetings(userId),
      this.qualifiedWithoutRequirement(userId), this.repeatedDiscrepancies(userId), this.activitySpike(userId),
      this.reportMismatch(userId), this.missedFollowUps(userId), this.dataQuality(userId),
    ])).flat();
    let created = 0;
    for (const d of found) if (await this.record(orgId, d)) created++;
    return created;
  }

  private async record(orgId: number, d: Detected): Promise<boolean> {
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO anomalies(org_id, user_id, lead_id, type, dedupe_key, severity, confidence, title, evidence)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [orgId, d.userId, d.leadId ?? null, d.type, d.key, d.severity, d.confidence, d.title, JSON.stringify(d.evidence)]);
    if (!row) return false;
    let reviewId: number | undefined;
    if (d.review) {
      const r = await this.db.one<{ id: number }>(
        `INSERT INTO review_items(org_id, lead_id, anomaly_id, subject_user_id, reason, priority, confidence) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [orgId, d.leadId ?? null, row.id, d.userId, d.title, d.severity, d.confidence]);
      reviewId = r!.id;
    }
    const managers = await this.scope.reviewersFor(d.userId, d.severity === 'high');
    const recipients = d.notifyRep ? [...managers, d.userId] : managers;
    await this.alerts.notify(orgId, recipients, {
      type: d.type, severity: d.severity, title: d.title,
      body: `Confidence ${d.confidence}%. ${String(d.evidence.summary ?? '')}`.trim(),
      entityType: reviewId ? 'review_item' : d.leadId ? 'lead' : 'anomaly', entityId: reviewId ?? d.leadId ?? row.id,
    });
    await this.audit.log(orgId, null, 'anomaly.detected', 'anomaly', row.id, { type: d.type, user_id: d.userId, confidence: d.confidence });
    return true;
  }

  private name = async (id: number) => (await this.db.one<{ name: string }>('SELECT name FROM users WHERE id = $1', [id]))?.name ?? `User ${id}`;

  /** Multiple leads with no supporting customer interaction (connected call, conducted meeting or conversation). */
  private async leadsWithoutInteractions(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT l.id, l.code FROM leads l
        WHERE l.assigned_to = $1 AND l.created_at > now() - interval '7 days' AND l.created_at < now() - interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id AND c.status = 'connected')
          AND NOT EXISTS (SELECT 1 FROM meetings m WHERE m.lead_id = l.id AND m.status = 'conducted')
          AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.lead_id = l.id)`, [userId]);
    if (rows.length < 3) return [];
    const week = isoWeek(new Date());
    return [{
      type: 'leads_without_interactions', key: `nointeract:${userId}:${week}:${Math.floor(rows.length / 3)}`, userId, severity: rows.length >= 6 ? 'high' : 'medium',
      confidence: Math.min(95, 50 + rows.length * 7), review: true,
      title: `${await this.name(userId)}: ${rows.length} leads in 7 days without a supporting customer interaction`,
      evidence: { summary: `Leads ${rows.map((r) => r.code).join(', ')} have no connected call, conducted meeting or conversation on record.`, leads: rows },
    }];
  }

  private async repeatedCustomer(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT coalesce(contact_norm, email_norm) AS contact, count(*)::int AS n, array_agg(code ORDER BY created_at) AS codes, min(id) AS first_id, max(id) AS last_id
         FROM leads WHERE assigned_to = $1 AND coalesce(contact_norm, email_norm) IS NOT NULL
        GROUP BY coalesce(contact_norm, email_norm) HAVING count(*) > 1`, [userId]);
    return Promise.all(rows.map(async (r) => ({
      type: 'repeated_customer', key: `repeat:${userId}:${r.contact}:${r.n}`, userId, leadId: r.last_id, severity: (r.n >= 3 ? 'high' : 'medium') as 'high' | 'medium',
      confidence: Math.min(98, 70 + r.n * 8), review: true,
      title: `${await this.name(userId)}: same customer submitted ${r.n} times (${r.codes.join(', ')})`,
      evidence: { summary: `Contact ${mask(r.contact)} appears on ${r.n} leads.`, codes: r.codes },
    })));
  }

  private async uncorroboratedMeetings(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT m.id, m.title, m.scheduled_at, m.lead_id, l.code FROM meetings m LEFT JOIN leads l ON l.id = m.lead_id
        WHERE m.user_id = $1 AND m.status = 'conducted' AND NOT m.client_confirmed AND m.scheduled_at > now() - interval '30 days'
          AND NOT EXISTS (SELECT 1 FROM check_ins c WHERE c.meeting_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.meeting_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = m.lead_id AND c.status = 'connected' AND abs(extract(epoch FROM c.started_at - m.scheduled_at)) < 3*86400)`, [userId]);
    return Promise.all(rows.map(async (m) => ({
      type: 'uncorroborated_meeting', key: `meeting:${m.id}`, userId, leadId: m.lead_id, severity: 'medium' as const, confidence: 65, review: true,
      title: `${await this.name(userId)}: meeting "${m.title}"${m.code ? ` (${m.code})` : ''} reported as conducted without corroboration`,
      evidence: { summary: 'No client confirmation, check-in, recording, or nearby connected call.', meetingId: m.id, scheduledAt: m.scheduled_at },
    })));
  }

  private async qualifiedWithoutRequirement(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT l.id, l.code, l.status FROM leads l
        WHERE l.assigned_to = $1 AND l.status IN ('qualified','meeting_scheduled','proposal','negotiation','won')
          AND coalesce(trim(l.requirements), '') = ''
          AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.lead_id = l.id AND jsonb_array_length(coalesce(v.analysis->'requirements','[]'::jsonb)) > 0)`, [userId]);
    return rows.map((l) => ({
      type: 'qualified_without_requirement', key: `qualnoreq:${l.id}`, userId, leadId: l.id, severity: 'medium' as const, confidence: 80, review: true,
      title: `${l.code} marked ${l.status} with no documented customer requirement`, evidence: { summary: 'Neither the lead nor any conversation records a requirement.' },
    }));
  }

  private async repeatedDiscrepancies(userId: number): Promise<Detected[]> {
    const r = await this.db.one(
      `SELECT count(*)::int AS n, array_agg(code) AS codes FROM leads
        WHERE assigned_to = $1 AND created_at > now() - interval '30 days'
          AND (verification_class = 'Potentially Misreported Lead' OR review_status = 'rejected')`, [userId]);
    if (!r || r.n < 3) return [];
    return [{
      type: 'repeated_discrepancies', key: `discrep:${userId}:${new Date().toISOString().slice(0, 7)}:${r.n}`, userId, severity: 'high', confidence: Math.min(90, 55 + r.n * 8), review: true,
      title: `${await this.name(userId)}: ${r.n} leads in 30 days with report/conversation discrepancies`,
      evidence: { summary: `Leads: ${r.codes.join(', ')}`, codes: r.codes },
    }];
  }

  private async activitySpike(userId: number): Promise<Detected[]> {
    const days = await this.db.query<{ d: string; n: number }>(
      `SELECT created_at::date::text AS d, count(*)::int AS n FROM leads WHERE assigned_to = $1 AND created_at > now() - interval '37 days' GROUP BY 1`, [userId]);
    const recent = days.filter((x) => new Date(x.d) > new Date(Date.now() - 7 * 86400e3));
    const base = days.filter((x) => new Date(x.d) <= new Date(Date.now() - 7 * 86400e3));
    const vals = Array.from({ length: 30 }, (_, i) => base.find((b) => b.d === new Date(Date.now() - (i + 7) * 86400e3).toISOString().slice(0, 10))?.n ?? 0);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    const out: Detected[] = [];
    for (const d of recent) {
      if (d.n >= 6 && d.n > mean + 3 * Math.max(sd, 0.5)) {
        out.push({
          type: 'activity_spike', key: `spike:${userId}:${d.d}`, userId, severity: 'medium', confidence: Math.min(90, 50 + Math.round((d.n - mean) * 5)), review: true,
          title: `${await this.name(userId)}: ${d.n} leads created on ${d.d} (usual ≈ ${mean.toFixed(1)}/day)`,
          evidence: { summary: 'Unusually large spike in lead creation; verify the supporting interactions.', date: d.d, count: d.n, baselineMean: +mean.toFixed(2) },
        });
      }
    }
    return out;
  }

  private async reportMismatch(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT r.id, r.report_date::text AS d, r.calls_claimed, r.meetings_claimed,
              (SELECT count(*)::int FROM calls c WHERE c.user_id = r.user_id AND c.started_at::date = r.report_date) AS calls_logged,
              (SELECT count(*)::int FROM meetings m WHERE m.user_id = r.user_id AND m.status = 'conducted' AND m.scheduled_at::date = r.report_date) AS meetings_logged
         FROM daily_reports r WHERE r.user_id = $1 AND r.report_date > current_date - 14`, [userId]);
    const out: Detected[] = [];
    for (const r of rows) {
      const callGap = r.calls_claimed > r.calls_logged * 1.3 + 2;
      const meetGap = r.meetings_claimed > r.meetings_logged + 1;
      if (!callGap && !meetGap) continue;
      out.push({
        type: 'report_mismatch', key: `report:${r.id}`, userId, severity: 'low', confidence: 60, review: true, notifyRep: true,
        title: `${await this.name(userId)}: daily report for ${r.d} differs from logged activity`,
        evidence: { summary: `Claimed ${r.calls_claimed} calls / ${r.meetings_claimed} meetings; logged ${r.calls_logged} calls / ${r.meetings_logged} conducted meetings.`, ...r },
      });
    }
    return out;
  }

  private async missedFollowUps(userId: number): Promise<Detected[]> {
    const rows = await this.db.query(
      `SELECT f.id, f.due_at, l.id AS lead_id, l.code FROM follow_ups f JOIN leads l ON l.id = f.lead_id
        WHERE f.user_id = $1 AND f.completed_at IS NULL AND f.due_at < now() - interval '1 day' AND l.status NOT IN ('won','lost')`, [userId]);
    return rows.map((f) => ({
      type: 'missed_follow_up', key: `followup:${f.id}`, userId, leadId: f.lead_id, severity: 'low' as const, confidence: 100, review: false, notifyRep: true,
      title: `Follow-up overdue on ${f.code}`, evidence: { summary: `Due ${new Date(f.due_at).toISOString().slice(0, 10)}.` },
    }));
  }

  private async dataQuality(userId: number): Promise<Detected[]> {
    const r = await this.db.one(
      `SELECT count(*)::int AS n, array_agg(code) AS codes FROM leads
        WHERE assigned_to = $1 AND created_at > now() - interval '30 days'
          AND ((contact_norm IS NULL OR length(contact_norm) <> 10) OR (email IS NULL AND company IS NULL) OR coalesce(trim(product_interest),'') = '')`, [userId]);
    if (!r || r.n < 3) return [];
    return [{
      type: 'data_quality', key: `dq:${userId}:${new Date().toISOString().slice(0, 7)}:${Math.floor(r.n / 3)}`, userId, severity: 'low', confidence: 100, review: false, notifyRep: true,
      title: `${await this.name(userId)}: ${r.n} leads with incomplete contact/product data this month`,
      evidence: { summary: `Leads: ${r.codes.slice(0, 10).join(', ')}` },
    }];
  }
}

function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - y.getTime()) / 86400e3 + 1) / 7)}`;
}
const mask = (s: string) => (s.length > 4 ? '••••' + s.slice(-4) : s);
