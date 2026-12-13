import { Controller, Get, Query } from '@nestjs/common';
import { Db } from '../db.js';
import { AuthUser, CurrentUser } from '../common/security.js';
import { ScopeService } from '../common/services.js';

interface Filters { users: number[]; from: string; to: string; source: string | null }

/** Leaderboard weights — verified outcomes and quality, never raw call volume. */
export const LEADERBOARD_WEIGHTS = {
  verifiedLeads: 25, qualified: 15, meetingsCompleted: 15, pipeline: 10, conversion: 10, revenue: 10, engagementQuality: 10, followUpDiscipline: 5,
};

@Controller('dashboard')
export class DashboardController {
  constructor(private db: Db, private scope: ScopeService) {}

  private async filters(u: AuthUser, q: Record<string, string>): Promise<Filters> {
    const visible = await this.scope.visibleUserIds(u);
    const params: unknown[] = [u.orgId];
    const where = [`u.org_id = $1`, `u.role = 'sales_rep'`];
    if (visible) { params.push(visible); where.push(`u.id = ANY($${params.length})`); }
    if (q.userId) { params.push(Number(q.userId)); where.push(`u.id = $${params.length}`); }
    if (q.teamId) { params.push(Number(q.teamId)); where.push(`u.team_id = $${params.length}`); }
    if (q.region) { params.push(q.region); where.push(`t.region = $${params.length}`); }
    const users = (await this.db.query<{ id: number }>(`SELECT u.id FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE ${where.join(' AND ')}`, params)).map((r) => r.id);
    const to = q.to || new Date().toISOString().slice(0, 10);
    const from = q.from || new Date(Date.now() - 29 * 86400e3).toISOString().slice(0, 10);
    return { users, from, to, source: q.source || null };
  }

  @Get('filters')
  async filterOptions(@CurrentUser() u: AuthUser) {
    const visible = await this.scope.visibleUserIds(u);
    const reps = await this.db.query(
      `SELECT u.id, u.name, u.team_id, t.region FROM users u LEFT JOIN teams t ON t.id = u.team_id
        WHERE u.org_id = $1 AND u.role = 'sales_rep' AND ($2::int[] IS NULL OR u.id = ANY($2)) ORDER BY u.name`, [u.orgId, visible]);
    const teams = await this.db.query(
      `SELECT t.id, t.name, t.region FROM teams t WHERE t.org_id = $1 AND ($2::int[] IS NULL OR t.id IN (SELECT team_id FROM users WHERE id = ANY($2))) ORDER BY t.name`, [u.orgId, visible]);
    const settings = await this.db.one('SELECT settings FROM organizations WHERE id = $1', [u.orgId]);
    const regions = [...new Set(teams.map((t: any) => t.region))];
    return { reps, teams, regions, sources: settings?.settings?.leadSources ?? [] };
  }

  @Get()
  async dashboard(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filters(u, q);
    const P = [f.users, f.from, f.to, f.source];
    const gran = ['day', 'week', 'month'].includes(q.granularity) ? q.granularity : 'day';

    const [reps, perRep, leadKpi, callKpi, meetKpi, fuKpi, revenue, trend, sources, classes] = await Promise.all([
      this.db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS enabled FROM users WHERE id = ANY($1)`, [f.users]),
      this.perRep(f),
      this.db.one(
        `SELECT count(*)::int AS new_leads,
                count(*) FILTER (WHERE verification_class IN ('Verified Genuine Lead','Likely Genuine Lead') OR review_status = 'approved')::int AS verified,
                count(*) FILTER (WHERE NOT (verification_class IN ('Verified Genuine Lead','Likely Genuine Lead') OR review_status = 'approved'))::int AS unverified,
                count(*) FILTER (WHERE status IN ('qualified','meeting_scheduled','proposal','negotiation','won'))::int AS qualified,
                count(*) FILTER (WHERE status = 'lost' OR review_status = 'rejected')::int AS rejected,
                count(*) FILTER (WHERE status = 'won')::int AS won,
                coalesce(sum(deal_value) FILTER (WHERE status NOT IN ('won','lost')), 0)::float8 AS pipeline
           FROM leads WHERE assigned_to = ANY($1) AND created_at >= $2::date AND created_at < $3::date + 1 AND ($4::text IS NULL OR lead_source = $4)`, P),
      this.db.one(
        `SELECT count(*)::int AS calls, count(*) FILTER (WHERE status = 'connected')::int AS connected,
                count(*) FILTER (WHERE status <> 'connected')::int AS unanswered,
                count(DISTINCT coalesce(lead_id::text, phone_norm)) FILTER (WHERE status = 'connected')::int AS unique_clients,
                coalesce(sum(duration_sec), 0)::int AS talk_sec
           FROM calls WHERE user_id = ANY($1) AND started_at >= $2::date AND started_at < $3::date + 1`, [f.users, f.from, f.to]),
      this.db.one(
        `SELECT count(*)::int AS scheduled, count(*) FILTER (WHERE status = 'conducted')::int AS conducted,
                count(*) FILTER (WHERE status = 'conducted' AND client_confirmed)::int AS confirmed
           FROM meetings WHERE user_id = ANY($1) AND scheduled_at >= $2::date AND scheduled_at < $3::date + 1`, [f.users, f.from, f.to]),
      this.db.one(
        `SELECT count(*)::int AS due, count(*) FILTER (WHERE completed_at IS NOT NULL)::int AS completed
           FROM follow_ups WHERE user_id = ANY($1) AND due_at >= $2::date AND due_at < least($3::date + 1, now())`, [f.users, f.from, f.to]),
      this.db.one(
        `SELECT coalesce(sum(revenue), 0)::float8 AS revenue FROM leads
          WHERE assigned_to = ANY($1) AND status = 'won' AND closed_at >= $2::date AND closed_at < $3::date + 1 AND ($4::text IS NULL OR lead_source = $4)`, P),
      this.trend(f, gran),
      this.db.query(
        `SELECT lead_source AS source, count(*)::int AS leads,
                count(*) FILTER (WHERE verification_class IN ('Verified Genuine Lead','Likely Genuine Lead'))::int AS verified,
                count(*) FILTER (WHERE status = 'won')::int AS won
           FROM leads WHERE assigned_to = ANY($1) AND created_at >= $2::date AND created_at < $3::date + 1 AND ($4::text IS NULL OR lead_source = $4)
          GROUP BY 1 ORDER BY 2 DESC`, P),
      this.db.query(
        `SELECT coalesce(verification_class, 'Not verified') AS classification, count(*)::int AS n
           FROM leads WHERE assigned_to = ANY($1) AND created_at >= $2::date AND created_at < $3::date + 1 AND ($4::text IS NULL OR lead_source = $4)
          GROUP BY 1 ORDER BY 2 DESC`, P),
    ]);
    const active = perRep.filter((r: any) => r.calls + r.meetings_scheduled + r.leads > 0).length;
    const funnel = await this.db.query(
      `SELECT status, count(*)::int AS n FROM leads WHERE assigned_to = ANY($1) AND created_at >= $2::date AND created_at < $3::date + 1 AND ($4::text IS NULL OR lead_source = $4) GROUP BY status`, P);

    return {
      period: { from: f.from, to: f.to, granularity: gran },
      kpis: {
        totalReps: reps?.total ?? 0, activeReps: active,
        calls: callKpi!.calls, callsConnected: callKpi!.connected, callsUnanswered: callKpi!.unanswered, uniqueClients: callKpi!.unique_clients,
        callsPerRep: f.users.length ? +(callKpi!.calls / f.users.length).toFixed(1) : 0, talkMinutes: Math.round(callKpi!.talk_sec / 60),
        newLeads: leadKpi!.new_leads, verifiedLeads: leadKpi!.verified, unverifiedLeads: leadKpi!.unverified,
        qualifiedLeads: leadKpi!.qualified, rejectedLeads: leadKpi!.rejected, wonLeads: leadKpi!.won,
        meetingsScheduled: meetKpi!.scheduled, meetingsConducted: meetKpi!.conducted, meetingsConfirmed: meetKpi!.confirmed,
        followUpsDue: fuKpi!.due, followUpsCompleted: fuKpi!.completed,
        followUpRate: fuKpi!.due ? Math.round((fuKpi!.completed / fuKpi!.due) * 100) : null,
        conversionRatio: leadKpi!.new_leads ? +((leadKpi!.won / leadKpi!.new_leads) * 100).toFixed(1) : 0,
        pipelineValue: leadKpi!.pipeline, revenue: revenue!.revenue,
      },
      perRep, trend, sources, classifications: classes, funnel,
    };
  }

  private perRep(f: Filters) {
    return this.db.query(
      `SELECT u.id, u.name, t.name AS team, t.region,
         (SELECT count(*)::int FROM calls c WHERE c.user_id = u.id AND c.started_at >= $2::date AND c.started_at < $3::date + 1) AS calls,
         (SELECT count(*)::int FROM calls c WHERE c.user_id = u.id AND c.status = 'connected' AND c.started_at >= $2::date AND c.started_at < $3::date + 1) AS connected,
         (SELECT count(DISTINCT coalesce(c.lead_id::text, c.phone_norm))::int FROM calls c WHERE c.user_id = u.id AND c.status = 'connected' AND c.started_at >= $2::date AND c.started_at < $3::date + 1) AS unique_clients,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = u.id AND l.created_at >= $2::date AND l.created_at < $3::date + 1 AND ($4::text IS NULL OR l.lead_source = $4)) AS leads,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = u.id AND l.created_at >= $2::date AND l.created_at < $3::date + 1 AND ($4::text IS NULL OR l.lead_source = $4)
             AND (l.verification_class IN ('Verified Genuine Lead','Likely Genuine Lead') OR l.review_status = 'approved')) AS verified,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = u.id AND l.created_at >= $2::date AND l.created_at < $3::date + 1 AND ($4::text IS NULL OR l.lead_source = $4)
             AND l.verification_class IN ('Potentially Misreported Lead','Duplicate Lead','Insufficient Evidence')) AS flagged,
         (SELECT count(*)::int FROM meetings m WHERE m.user_id = u.id AND m.scheduled_at >= $2::date AND m.scheduled_at < $3::date + 1) AS meetings_scheduled,
         (SELECT count(*)::int FROM meetings m WHERE m.user_id = u.id AND m.status = 'conducted' AND m.scheduled_at >= $2::date AND m.scheduled_at < $3::date + 1) AS meetings_conducted,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = u.id AND l.status = 'won' AND l.closed_at >= $2::date AND l.closed_at < $3::date + 1) AS won,
         (SELECT coalesce(sum(l.revenue),0)::float8 FROM leads l WHERE l.assigned_to = u.id AND l.status = 'won' AND l.closed_at >= $2::date AND l.closed_at < $3::date + 1) AS revenue,
         (SELECT coalesce(sum(l.deal_value),0)::float8 FROM leads l WHERE l.assigned_to = u.id AND l.status NOT IN ('won','lost') AND l.created_at >= $2::date AND l.created_at < $3::date + 1) AS pipeline,
         (SELECT round(avg(v.quality_score))::int FROM conversations v WHERE v.user_id = u.id AND v.occurred_at >= $2::date AND v.occurred_at < $3::date + 1) AS quality,
         (SELECT CASE WHEN count(*) = 0 THEN NULL ELSE round(100.0 * count(*) FILTER (WHERE f.completed_at IS NOT NULL) / count(*))::int END
            FROM follow_ups f WHERE f.user_id = u.id AND f.due_at >= $2::date AND f.due_at < least($3::date + 1, now())) AS follow_up_rate
       FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = ANY($1) ORDER BY u.name`, [f.users, f.from, f.to, f.source]);
  }

  private trend(f: Filters, gran: string) {
    return this.db.query(
      `WITH buckets AS (SELECT generate_series(date_trunc('${gran}', $2::date), date_trunc('${gran}', $3::date), interval '1 ${gran}') AS b)
       SELECT to_char(b, 'YYYY-MM-DD') AS bucket,
         (SELECT count(*)::int FROM calls c WHERE c.user_id = ANY($1) AND date_trunc('${gran}', c.started_at) = b AND c.started_at >= $2::date AND c.started_at < $3::date + 1) AS calls,
         (SELECT count(*)::int FROM calls c WHERE c.user_id = ANY($1) AND c.status = 'connected' AND date_trunc('${gran}', c.started_at) = b AND c.started_at >= $2::date AND c.started_at < $3::date + 1) AS connected,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = ANY($1) AND date_trunc('${gran}', l.created_at) = b AND l.created_at >= $2::date AND l.created_at < $3::date + 1 AND ($4::text IS NULL OR l.lead_source = $4)) AS leads,
         (SELECT count(*)::int FROM leads l WHERE l.assigned_to = ANY($1) AND date_trunc('${gran}', l.created_at) = b AND l.created_at >= $2::date AND l.created_at < $3::date + 1 AND ($4::text IS NULL OR l.lead_source = $4)
             AND l.verification_class IN ('Verified Genuine Lead','Likely Genuine Lead')) AS verified,
         (SELECT count(*)::int FROM meetings m WHERE m.user_id = ANY($1) AND m.status = 'conducted' AND date_trunc('${gran}', m.scheduled_at) = b AND m.scheduled_at >= $2::date AND m.scheduled_at < $3::date + 1) AS meetings,
         (SELECT coalesce(sum(l.revenue),0)::float8 FROM leads l WHERE l.assigned_to = ANY($1) AND l.status = 'won' AND date_trunc('${gran}', l.closed_at) = b AND l.closed_at >= $2::date AND l.closed_at < $3::date + 1) AS revenue
       FROM buckets ORDER BY b`, [f.users, f.from, f.to, f.source]);
  }

  @Get('leaderboard')
  async leaderboard(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const f = await this.filters(u, q);
    const rows: any[] = await this.perRep(f);
    const qualified = await this.db.query<{ id: number; n: number }>(
      `SELECT assigned_to AS id, count(*)::int AS n FROM leads WHERE assigned_to = ANY($1) AND created_at >= $2::date AND created_at < $3::date + 1
          AND status IN ('qualified','meeting_scheduled','proposal','negotiation','won') AND review_status <> 'rejected' GROUP BY 1`, [f.users, f.from, f.to]);
    for (const r of rows) {
      r.qualified = qualified.find((x) => x.id === r.id)?.n ?? 0;
      r.conversion = r.leads ? +((r.won / r.leads) * 100).toFixed(1) : 0;
    }
    const max = (k: string) => Math.max(1, ...rows.map((r) => Number(r[k]) || 0));
    const m = { verified: max('verified'), qualified: max('qualified'), meetings: max('meetings_conducted'), pipeline: max('pipeline'), conversion: max('conversion'), revenue: max('revenue') };
    const W = LEADERBOARD_WEIGHTS;
    for (const r of rows) {
      const parts = {
        verifiedLeads: (r.verified / m.verified) * W.verifiedLeads,
        qualified: (r.qualified / m.qualified) * W.qualified,
        meetingsCompleted: (r.meetings_conducted / m.meetings) * W.meetingsCompleted,
        pipeline: (r.pipeline / m.pipeline) * W.pipeline,
        conversion: (r.conversion / m.conversion) * W.conversion,
        revenue: (r.revenue / m.revenue) * W.revenue,
        engagementQuality: ((r.quality ?? 0) / 100) * W.engagementQuality,
        followUpDiscipline: ((r.follow_up_rate ?? 0) / 100) * W.followUpDiscipline,
      };
      r.breakdown = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, +v.toFixed(1)]));
      r.score = Math.round(Object.values(parts).reduce((a, b) => a + b, 0));
    }
    rows.sort((a, b) => b.score - a.score);
    rows.forEach((r, i) => (r.rank = i + 1));
    return { period: { from: f.from, to: f.to }, weights: W, rows };
  }
}
