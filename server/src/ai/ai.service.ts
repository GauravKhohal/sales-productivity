import { Injectable } from '@nestjs/common';
import { Db } from '../db.js';
import { AlertService, AuditService, ScopeService } from '../common/services.js';
import { analyzeWithClaude } from './claude-analyzer.js';
import type { ConversationAnalysis, QualityCriterionConfig, Segment } from './types.js';
import { DEFAULT_QUALITY_CRITERIA } from './types.js';
import { verifyLead, VerificationResult } from './verification.js';

export interface OrgSettings {
  products: string[];
  competitors: string[];
  leadSources: string[];
  regions: string[];
  qualityCriteria: QualityCriterionConfig[];
  recordingRetentionDays: number;
  requireCheckIn: boolean;
}

export const DEFAULT_SETTINGS: OrgSettings = {
  products: ['CRM Suite', 'ERP Cloud', 'HR & Payroll', 'Cloud Backup', 'Cybersecurity Audit'],
  competitors: ['Salesforce', 'Zoho', 'SAP', 'Tally', 'Freshworks', 'HubSpot', 'Odoo', 'Darwinbox', 'Keka', 'Acronis'],
  leadSources: ['Website', 'Referral', 'Cold Call', 'Trade Show', 'LinkedIn', 'Partner', 'Inbound Call'],
  regions: ['North', 'South', 'East', 'West'],
  qualityCriteria: DEFAULT_QUALITY_CRITERIA,
  recordingRetentionDays: 180,
  requireCheckIn: false,
};

@Injectable()
export class SettingsService {
  constructor(private db: Db) {}
  async get(orgId: number): Promise<OrgSettings> {
    const row = await this.db.one<{ settings: Partial<OrgSettings> }>('SELECT settings FROM organizations WHERE id = $1', [orgId]);
    return { ...DEFAULT_SETTINGS, ...(row?.settings ?? {}) };
  }
  async update(orgId: number, patch: Partial<OrgSettings>) {
    const merged = { ...(await this.get(orgId)), ...patch };
    await this.db.query('UPDATE organizations SET settings = $1 WHERE id = $2', [JSON.stringify(merged), orgId]);
    return merged;
  }
}

@Injectable()
export class AiService {
  constructor(private db: Db, private settings: SettingsService, private alerts: AlertService, private audit: AuditService, private scope: ScopeService) {}

  async segments(conversationId: number): Promise<Segment[]> {
    return this.db.query<Segment>('SELECT seq, speaker_role, speaker_name, start_sec, end_sec, text FROM transcript_segments WHERE conversation_id = $1 ORDER BY seq', [conversationId]);
  }

  /** Conversation intelligence: extract requirements, budget, intent… and store with citations. */
  async analyzeConversation(conversationId: number): Promise<ConversationAnalysis | null> {
    const conv = await this.db.one('SELECT id, org_id FROM conversations WHERE id = $1', [conversationId]);
    if (!conv) return null;
    const segs = await this.segments(conversationId);
    if (!segs.length) return null;
    const s = await this.settings.get(conv.org_id);
    const { analysis, engine } = await analyzeWithClaude(segs, { products: s.products, competitors: s.competitors, criteria: s.qualityCriteria });
    stampConversation(analysis, conversationId);
    await this.db.query(
      `UPDATE conversations SET analysis = $1, analysis_engine = $2, quality_score = $3, summary = $4, transcript_status = 'completed' WHERE id = $5`,
      [JSON.stringify(analysis), engine, analysis.quality.score, analysis.summary, conversationId]);
    return analysis;
  }

  /** Gathers all evidence for a lead, scores it, persists the result, and routes to review when needed. */
  async verify(leadId: number, actorId: number | null = null): Promise<VerificationResult & { id: number }> {
    const lead = await this.db.one('SELECT * FROM leads WHERE id = $1', [leadId]);
    const convs = await this.db.query(
      `SELECT c.id, c.consent_status, c.occurred_at, c.analysis, c.analysis_engine,
              (SELECT count(*)::int FROM transcript_segments s WHERE s.conversation_id = c.id AND s.speaker_role = 'client') AS client_turns
         FROM conversations c WHERE c.lead_id = $1`, [leadId]);
    for (const c of convs) if (c.analysis == null && c.client_turns > 0) c.analysis = await this.analyzeConversation(c.id);
    const calls = await this.db.query('SELECT status, duration_sec, started_at FROM calls WHERE lead_id = $1', [leadId]);
    const meetings = await this.db.query('SELECT status, client_confirmed, scheduled_at, title FROM meetings WHERE lead_id = $1', [leadId]);
    const followUps = await this.db.query('SELECT due_at, completed_at FROM follow_ups WHERE lead_id = $1', [leadId]);
    const duplicates = await this.findDuplicates(lead);
    const hist = await this.db.one<{ total: number; flagged: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE review_status = 'rejected' OR verification_class IN ('Potentially Misreported Lead','Duplicate Lead'))::int AS flagged
         FROM leads WHERE assigned_to = $1 AND id <> $2 AND created_at > now() - interval '90 days'`, [lead.assigned_to, leadId]);

    const result = verifyLead({
      lead: { ...lead, budget: lead.budget, expected_closure_date: lead.expected_closure_date },
      conversations: convs.map((c) => ({ id: c.id, consent_status: c.consent_status, occurred_at: String(c.occurred_at), analysis: c.analysis, clientTurns: c.client_turns })),
      calls: calls.map((c) => ({ ...c, started_at: String(c.started_at) })),
      meetings: meetings.map((m) => ({ ...m, scheduled_at: new Date(m.scheduled_at).toISOString() })),
      followUps: followUps.map((f) => ({ due_at: String(f.due_at), completed_at: f.completed_at ? String(f.completed_at) : null })),
      duplicates,
      repHistory: hist ?? { total: 0, flagged: 0 },
    });

    const engine = convs.some((c) => String(c.analysis_engine ?? '').startsWith('claude')) ? 'rules-v1+claude' : 'rules-v1';
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO lead_verifications(lead_id, score, classification, factors, explanation, citations, contradictions, engine)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [leadId, result.score, result.classification, JSON.stringify(result.factors), result.explanation, JSON.stringify(result.citations), JSON.stringify(result.contradictions), engine]);
    await this.db.query(
      `UPDATE leads SET verification_score = $1, verification_class = $2, duplicate_of = $3 WHERE id = $4`,
      [result.score, result.classification, duplicates[0]?.id ?? null, leadId]);
    await this.audit.log(lead.org_id, actorId, 'lead.verified', 'lead', leadId, { score: result.score, classification: result.classification, engine });

    if (result.needsReview) await this.ensureReviewItem(lead, result);
    return { ...result, id: row!.id };
  }

  async findDuplicates(lead: any) {
    return this.db.query(
      `SELECT l.id, l.code, u.name AS assigned_name, l.created_at::text AS created_at,
              CASE WHEN l.contact_norm = $2 THEN 'same phone number' WHEN l.email_norm = $3 THEN 'same email'
                   ELSE 'same customer & company' END AS match
         FROM leads l JOIN users u ON u.id = l.assigned_to
        WHERE l.org_id = $1 AND l.id <> $4 AND l.created_at <= $5 AND l.duplicate_of IS NULL AND l.status <> 'lost'
          AND ( (l.contact_norm IS NOT NULL AND l.contact_norm = $2)
             OR (l.email_norm IS NOT NULL AND l.email_norm = $3)
             OR (lower(l.customer_name) = lower($6) AND lower(coalesce(l.company,'')) = lower(coalesce($7,'')) AND $7 IS NOT NULL) )
        ORDER BY l.created_at LIMIT 3`,
      [lead.org_id, lead.contact_norm, lead.email_norm, lead.id, lead.created_at, lead.customer_name, lead.company]);
  }

  private async ensureReviewItem(lead: any, r: VerificationResult) {
    const existing = await this.db.one(`SELECT id FROM review_items WHERE lead_id = $1 AND anomaly_id IS NULL AND status IN ('pending','clarification_requested','escalated')`, [lead.id]);
    const priority = r.classification === 'Potentially Misreported Lead' || r.classification === 'Duplicate Lead' ? 'high' : r.classification === 'Needs Manager Review' ? 'medium' : 'low';
    const reason = `${r.classification} (score ${r.score})`;
    if (existing) {
      await this.db.query('UPDATE review_items SET reason = $1, priority = $2, confidence = $3 WHERE id = $4', [reason, priority, r.score, existing.id]);
      return;
    }
    // Already decided by a manager → only reopen if the classification got worse than before.
    if (['approved', 'rejected'].includes(lead.review_status) && lead.verification_class === r.classification) return;
    const item = await this.db.one<{ id: number }>(
      `INSERT INTO review_items(org_id, lead_id, subject_user_id, reason, priority, confidence) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [lead.org_id, lead.id, lead.assigned_to, reason, priority, r.score]);
    await this.db.query(`UPDATE leads SET review_status = 'pending' WHERE id = $1`, [lead.id]);
    const recipients = await this.scope.reviewersFor(lead.assigned_to, priority === 'high');
    const type = r.classification === 'Duplicate Lead' ? 'duplicate_lead' : r.classification === 'Insufficient Evidence' ? 'lead_without_evidence'
      : r.classification === 'Potentially Misreported Lead' ? 'reporting_discrepancy' : 'lead_needs_approval';
    await this.alerts.notify(lead.org_id, recipients, {
      type, severity: priority as any, title: `${lead.code}: ${r.classification}`, body: r.explanation.slice(0, 400), entityType: 'review_item', entityId: item!.id,
    });
  }
}

function stampConversation(a: ConversationAnalysis, conversationId: number) {
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (Array.isArray(v.cites)) v.cites.forEach((c: any) => (c.conversationId = conversationId));
      Object.values(v).forEach(walk);
    }
  };
  walk(a);
}
