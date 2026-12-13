import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query, Req, Res,
  UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { Db } from '../db.js';
import { AuthUser, CurrentUser, Roles, clientIp } from '../common/security.js';
import { AuditService, ScopeService } from '../common/services.js';
import { AiService, SettingsService } from '../ai/ai.service.js';
import { parseTranscript } from '../ai/transcript.js';
import { deleteObject, getObject, newObjectKey, putObject } from './storage.js';
import { sttProvider } from './stt.js';

const AUDIO_TYPES = /^audio\/(mpeg|mp3|wav|x-wav|wave|ogg|webm|mp4|m4a|x-m4a|aac|flac)$|^video\/(mp4|webm)$/;

@Controller('conversations')
export class ConversationsController {
  constructor(private db: Db, private scope: ScopeService, private audit: AuditService, private ai: AiService, private settings: SettingsService) {}

  @Get()
  @Roles('sales_rep', 'sales_manager', 'auditor')
  async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const ids = await this.scope.visibleUserIds(u);
    const params: unknown[] = [u.orgId];
    const where = ['c.org_id = $1'];
    if (ids) { params.push(ids); where.push(`c.user_id = ANY($${params.length})`); }
    if (q.leadId) { params.push(Number(q.leadId)); where.push(`c.lead_id = $${params.length}`); }
    if (q.userId) { params.push(Number(q.userId)); where.push(`c.user_id = $${params.length}`); }
    return this.db.query(
      `SELECT c.id, c.source, c.occurred_at, c.duration_sec, c.consent_status, c.transcript_status, c.quality_score, c.summary, c.analysis_engine,
              (c.audio_object_key IS NOT NULL AND c.audio_deleted_at IS NULL) AS has_audio,
              c.analysis->>'interestLevel' AS interest_level, (c.analysis->>'genuineOpportunity')::boolean AS genuine,
              l.id AS lead_id, l.code AS lead_code, l.customer_name, u.name AS rep_name
         FROM conversations c JOIN users u ON u.id = c.user_id LEFT JOIN leads l ON l.id = c.lead_id
        WHERE ${where.join(' AND ')} ORDER BY c.occurred_at DESC LIMIT 200`, params);
  }

  /** Transcript & analysis. Super admins are deliberately excluded (data minimisation). */
  @Get(':id')
  @Roles('sales_rep', 'sales_manager', 'auditor')
  async get(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const c = await this.load(u, id);
    const segments = await this.ai.segments(id);
    await this.logAccess(u, id, 'view_transcript', req);
    const { audio_object_key, ...rest } = c;
    return { ...rest, has_audio: !!audio_object_key && !c.audio_deleted_at, segments };
  }

  /** Authorised playback: managers and auditors only; every play is access-logged. */
  @Get(':id/audio')
  @Roles('sales_manager', 'auditor')
  async audio(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: Request, @Res() res: Response) {
    const c = await this.load(u, id);
    if (!c.audio_object_key || c.audio_deleted_at) throw new NotFoundException('No recording available (never uploaded or deleted under retention policy)');
    if (c.consent_status !== 'obtained') throw new ForbiddenException('Recording consent not on file');
    const data = getObject(c.audio_object_key);
    await this.logAccess(u, id, 'play_audio', req);
    await this.audit.log(u.orgId, u.id, 'recording.accessed', 'conversation', id, {}, clientIp(req));
    res.setHeader('Content-Type', c.audio_mime ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(data.length));
    res.end(data);
  }

  @Post()
  @Roles('sales_rep', 'sales_manager')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'audio', maxCount: 1 }, { name: 'transcriptFile', maxCount: 1 }], { limits: { fileSize: 200 * 1024 * 1024 } }))
  async create(
    @CurrentUser() u: AuthUser,
    @Body() b: Record<string, string>,
    @UploadedFiles() files: { audio?: Express.Multer.File[]; transcriptFile?: Express.Multer.File[] },
    @Req() req: Request,
  ) {
    const leadId = Number(b.lead_id);
    if (!leadId) throw new BadRequestException('lead_id is required');
    const lead = await this.scope.assertLeadAccess(u, leadId);
    const audio = files?.audio?.[0];
    const transcriptText = files?.transcriptFile?.[0]?.buffer.toString('utf8') ?? b.transcript ?? '';
    if (!audio && !transcriptText.trim()) throw new BadRequestException('Provide a recording, a transcript, or both');

    // Consent: recordings are only accepted with documented consent.
    let consent = b.consent_status;
    if (audio) {
      if (consent !== 'obtained') throw new BadRequestException('Recordings can only be stored when the client consented to recording');
      if (!b.consent_method) throw new BadRequestException('Record how consent was obtained (e.g. IVR announcement, verbal on record)');
      if (!AUDIO_TYPES.test(audio.mimetype)) throw new BadRequestException(`Unsupported audio type ${audio.mimetype}`);
    } else if (consent !== 'obtained') consent = 'not_required_no_audio';

    if (b.call_id) {
      const call = await this.db.one('SELECT lead_id FROM calls WHERE id = $1', [Number(b.call_id)]);
      if (!call || call.lead_id !== leadId) throw new BadRequestException('call_id does not belong to this lead');
    }
    if (b.meeting_id) {
      const m = await this.db.one('SELECT lead_id FROM meetings WHERE id = $1', [Number(b.meeting_id)]);
      if (!m || m.lead_id !== leadId) throw new BadRequestException('meeting_id does not belong to this lead');
    }

    const settings = await this.settings.get(u.orgId);
    let key: string | null = null;
    if (audio) { key = newObjectKey('recordings'); putObject(key, audio.buffer); }
    const ownerId = lead.assigned_to;
    const repName = (await this.db.one('SELECT name FROM users WHERE id = $1', [ownerId]))?.name;

    let segments = transcriptText.trim() ? parseTranscript(transcriptText, repName) : [];
    let transcriptStatus = segments.length ? 'completed' : 'pending';
    if (!segments.length && audio) {
      const stt = sttProvider();
      if (stt) {
        try { segments = await stt.transcribe(audio.buffer, audio.mimetype, { repName: repName ?? '' }); transcriptStatus = 'completed'; }
        catch { transcriptStatus = 'failed'; }
      }
    }
    const duration = Number(b.duration_sec) || (segments.length ? segments[segments.length - 1].end_sec ?? null : null);
    const conv = await this.db.one(
      `INSERT INTO conversations(org_id, user_id, lead_id, call_id, meeting_id, source, occurred_at, duration_sec, consent_status, consent_method, consent_at,
                                 audio_object_key, audio_mime, audio_size, retention_until, transcript_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, current_date + $15::int, $16) RETURNING id`,
      [u.orgId, ownerId, leadId, b.call_id ? Number(b.call_id) : null, b.meeting_id ? Number(b.meeting_id) : null,
        b.source || (audio ? 'meeting_upload' : 'manual_transcript'), b.occurred_at || new Date().toISOString(), duration, consent,
        b.consent_method || null, consent === 'obtained' ? b.consent_at || new Date().toISOString() : null,
        key, audio?.mimetype ?? null, audio?.size ?? null, settings.recordingRetentionDays, transcriptStatus]);
    for (const s of segments) {
      await this.db.query(
        `INSERT INTO transcript_segments(conversation_id, seq, speaker_role, speaker_name, start_sec, end_sec, text) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [conv.id, s.seq, s.speaker_role, s.speaker_name ?? null, s.start_sec, s.end_sec ?? null, s.text]);
    }
    await this.audit.log(u.orgId, u.id, 'conversation.created', 'conversation', conv.id, { lead_id: leadId, audio: !!audio, consent, segments: segments.length }, clientIp(req));
    const analysis = segments.length ? await this.ai.analyzeConversation(conv.id) : null;
    const verification = await this.ai.verify(leadId, u.id);
    return {
      id: conv.id, transcriptStatus, segments: segments.length, analysis, verification,
      note: transcriptStatus === 'pending' ? 'Recording stored encrypted. No speech-to-text provider is configured, so attach the transcript to enable analysis.' : undefined,
    };
  }

  /** Attach / replace a transcript for an existing conversation (e.g. after STT completes). */
  @Post(':id/transcript')
  @Roles('sales_rep', 'sales_manager')
  @HttpCode(200)
  async attachTranscript(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: { transcript: string }, @Req() req: Request) {
    const c = await this.load(u, id);
    const repName = (await this.db.one('SELECT name FROM users WHERE id = $1', [c.user_id]))?.name;
    const segs = parseTranscript(b.transcript ?? '', repName);
    if (!segs.length) throw new BadRequestException('Could not find any "Speaker: text" lines in the transcript');
    await this.db.query('DELETE FROM transcript_segments WHERE conversation_id = $1', [id]);
    for (const s of segs) {
      await this.db.query(`INSERT INTO transcript_segments(conversation_id, seq, speaker_role, speaker_name, start_sec, end_sec, text) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, s.seq, s.speaker_role, s.speaker_name ?? null, s.start_sec, s.end_sec ?? null, s.text]);
    }
    await this.audit.log(u.orgId, u.id, 'conversation.transcript_attached', 'conversation', id, { segments: segs.length }, clientIp(req));
    const analysis = await this.ai.analyzeConversation(id);
    if (c.lead_id) await this.ai.verify(c.lead_id, u.id);
    return { segments: segs.length, analysis };
  }

  @Post(':id/analyze')
  @Roles('sales_manager', 'auditor', 'sales_rep')
  @HttpCode(200)
  async reanalyze(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const c = await this.load(u, id);
    const analysis = await this.ai.analyzeConversation(id);
    if (c.lead_id) await this.ai.verify(c.lead_id, u.id);
    return analysis;
  }

  @Delete(':id/audio')
  @Roles('sales_manager', 'super_admin')
  async deleteAudio(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: Request) {
    const c = await this.db.one('SELECT * FROM conversations WHERE id = $1 AND org_id = $2', [id, u.orgId]);
    if (!c) throw new NotFoundException();
    if (u.role === 'sales_manager') await this.scope.assertUserAccess(u, c.user_id);
    if (c.audio_object_key && !c.audio_deleted_at) deleteObject(c.audio_object_key);
    await this.db.query('UPDATE conversations SET audio_deleted_at = now() WHERE id = $1', [id]);
    await this.audit.log(u.orgId, u.id, 'recording.deleted', 'conversation', id, { reason: 'manual' }, clientIp(req));
    return { ok: true };
  }

  private async load(u: AuthUser, id: number) {
    const c = await this.db.one('SELECT * FROM conversations WHERE id = $1 AND org_id = $2', [id, u.orgId]);
    if (!c) throw new NotFoundException('Conversation not found');
    await this.scope.assertUserAccess(u, c.user_id);
    return c;
  }

  private logAccess(u: AuthUser, id: number, action: string, req: Request) {
    return this.db.query('INSERT INTO access_logs(org_id, user_id, resource_type, resource_id, action, ip) VALUES ($1,$2,$3,$4,$5,$6)',
      [u.orgId, u.id, 'conversation', id, action, clientIp(req)]);
  }
}
