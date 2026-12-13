import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import crypto from 'node:crypto';
import { Db } from '../db.js';
import type { AuthUser } from './security.js';

/** Row-level visibility rules shared by every module. */
@Injectable()
export class ScopeService {
  constructor(private db: Db) {}

  /**
   * IDs of sales users whose records `user` may see, or null for "whole organisation".
   * - Rep: only themselves.
   * - Manager: members of teams they manage (and themselves).
   * - Auditor / Super admin: everyone in the org.
   */
  async visibleUserIds(user: AuthUser): Promise<number[] | null> {
    if (user.role === 'sales_rep') return [user.id];
    if (user.role === 'sales_manager') {
      const rows = await this.db.query<{ id: number }>(
        `SELECT u.id FROM users u JOIN teams t ON t.id = u.team_id WHERE t.manager_id = $1
         UNION SELECT $1::int`, [user.id]);
      return rows.map((r) => r.id);
    }
    return null;
  }

  async assertLeadAccess(user: AuthUser, leadId: number) {
    const lead = await this.db.one<{ assigned_to: number; org_id: number }>('SELECT assigned_to, org_id FROM leads WHERE id = $1', [leadId]);
    if (!lead || lead.org_id !== user.orgId) throw new NotFoundException('Lead not found');
    const ids = await this.visibleUserIds(user);
    if (ids && !ids.includes(lead.assigned_to)) throw new ForbiddenException('Lead not in your scope');
    return lead;
  }

  async assertUserAccess(user: AuthUser, targetUserId: number) {
    const ids = await this.visibleUserIds(user);
    if (ids && !ids.includes(targetUserId)) throw new ForbiddenException('User not in your scope');
  }

  /** Managers responsible for a given sales user (plus org auditors when includeAuditors). */
  async reviewersFor(userId: number, includeAuditors = false): Promise<number[]> {
    const rows = await this.db.query<{ id: number }>(
      `SELECT t.manager_id AS id FROM users u JOIN teams t ON t.id = u.team_id WHERE u.id = $1 AND t.manager_id IS NOT NULL
       ${includeAuditors ? `UNION SELECT a.id FROM users a WHERE a.role = 'auditor' AND a.active AND a.org_id = (SELECT org_id FROM users WHERE id = $1)` : ''}`,
      [userId]);
    return rows.map((r) => r.id);
  }
}

/** Deterministic JSON (sorted keys) so hashes survive JSONB key reordering. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v as object).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(',')}}`;
}

/** Append-only, hash-chained audit log. Each entry hashes the previous entry's hash. */
@Injectable()
export class AuditService {
  constructor(private db: Db) {}

  async log(orgId: number, actorId: number | null, action: string, entityType: string, entityId: string | number | null, details: object = {}, ip?: string) {
    await this.db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(424242)');
      const prev = (await q.query<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'))[0]?.hash ?? 'GENESIS';
      const createdAt = new Date().toISOString();
      const payload = canonical([orgId, actorId, action, entityType, entityId == null ? null : String(entityId), details, createdAt, prev]);
      const hash = crypto.createHash('sha256').update(payload).digest('hex');
      await q.query(
        `INSERT INTO audit_log(org_id, actor_id, action, entity_type, entity_id, details, ip, created_at, prev_hash, hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [orgId, actorId, action, entityType, entityId == null ? null : String(entityId), canonical(details), ip ?? null, createdAt, prev, hash]);
    });
  }

  /** Recompute the chain; returns the first broken entry id, if any. */
  async verifyChain() {
    const rows = await this.db.query('SELECT * FROM audit_log ORDER BY id');
    let prev = 'GENESIS';
    for (const r of rows) {
      const payload = canonical([r.org_id, r.actor_id, r.action, r.entity_type, r.entity_id, r.details, new Date(r.created_at).toISOString(), prev]);
      const hash = crypto.createHash('sha256').update(payload).digest('hex');
      if (r.prev_hash !== prev || r.hash !== hash) return { valid: false, entries: rows.length, brokenAt: r.id };
      prev = r.hash;
    }
    return { valid: true, entries: rows.length, brokenAt: null };
  }
}

@Injectable()
export class AlertService {
  constructor(private db: Db) {}

  async notify(orgId: number, recipients: number[], a: { type: string; severity?: 'low' | 'medium' | 'high'; title: string; body?: string; entityType?: string; entityId?: number }) {
    for (const r of [...new Set(recipients)]) {
      await this.db.query(
        `INSERT INTO alerts(org_id, recipient_id, type, severity, title, body, entity_type, entity_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [orgId, r, a.type, a.severity ?? 'medium', a.title, a.body ?? null, a.entityType ?? null, a.entityId ?? null]);
    }
  }
}

/** Indian numbers are stored as their last 10 digits for duplicate matching. */
export const normPhone = (p?: string | null) => {
  const d = (p ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d || null;
};
export const normEmail = (e?: string | null) => (e ? e.trim().toLowerCase() : null);

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
