import { Injectable } from '@nestjs/common';
import { Db } from '../db.js';
import { AuditService } from '../common/services.js';
import { deleteObject } from '../conversations/storage.js';

@Injectable()
export class ComplianceService {
  constructor(private db: Db, private audit: AuditService) {}

  /** Deletes recording audio past its retention date. Transcripts/analysis are kept as business records. */
  async purgeExpiredRecordings(orgId?: number, actorId: number | null = null) {
    const rows = await this.db.query(
      `SELECT id, org_id, audio_object_key FROM conversations
        WHERE audio_object_key IS NOT NULL AND audio_deleted_at IS NULL AND retention_until < current_date ${orgId ? 'AND org_id = $1' : ''}`, orgId ? [orgId] : []);
    for (const r of rows) {
      try { deleteObject(r.audio_object_key); } catch { /* already gone */ }
      await this.db.query('UPDATE conversations SET audio_deleted_at = now() WHERE id = $1', [r.id]);
      await this.audit.log(r.org_id, actorId, 'recording.deleted', 'conversation', r.id, { reason: 'retention_policy' });
    }
    return { deleted: rows.length };
  }
}
