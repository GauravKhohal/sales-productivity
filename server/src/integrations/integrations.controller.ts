import { BadRequestException, Body, Controller, Headers, HttpCode, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { Db } from '../db.js';
import { config } from '../config.js';
import { Public } from '../common/security.js';
import { AuditService, normPhone } from '../common/services.js';
import { AiService } from '../ai/ai.service.js';

/**
 * Inbound webhooks from approved business telephony and calendar providers.
 * Provider-specific payloads (Exotel, Knowlarity, Twilio, Google/Microsoft calendar…)
 * are mapped to the normalised shapes below by a thin adapter or the provider's
 * webhook templating. Requests are authenticated with an HMAC-SHA256 signature of
 * the raw JSON body: header `X-Signature: sha256=<hex>`.
 *
 * Calls are matched to the salesperson by their registered business phone/email,
 * and to leads by the customer's phone number.
 */
@Controller('integrations')
export class IntegrationsController {
  constructor(private db: Db, private audit: AuditService, private ai: AiService) {}

  private verify(req: Request & { rawBody?: Buffer }, sig: string | undefined, secret: string) {
    const body = req.rawBody ?? Buffer.from(JSON.stringify(req.body));
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw new UnauthorizedException('Bad signature');
  }

  /**
   * Body: { provider_call_id, agent_phone | agent_email, customer_phone, direction, started_at,
   *         duration_sec, status: connected|unanswered|busy|failed }
   */
  @Public()
  @Post('telephony/:provider/calls')
  @HttpCode(200)
  async telephonyCall(@Param('provider') provider: string, @Body() b: any, @Headers('x-signature') sig: string, @Req() req: Request) {
    this.verify(req, sig, config.telephonyWebhookSecret);
    if (!b.provider_call_id || !b.customer_phone || !b.started_at) throw new BadRequestException('provider_call_id, customer_phone and started_at are required');
    const agent = await this.db.one(
      `SELECT id, org_id FROM users WHERE active AND role IN ('sales_rep','sales_manager') AND (lower(email) = lower($1) OR right(regexp_replace(coalesce(phone,''), '\\D', '', 'g'), 10) = $2)`,
      [b.agent_email ?? '', normPhone(b.agent_phone) ?? '-']);
    if (!agent) throw new BadRequestException('Unknown agent');
    const phone = normPhone(b.customer_phone);
    const lead = await this.db.one(`SELECT id FROM leads WHERE assigned_to = $1 AND contact_norm = $2 ORDER BY (duplicate_of IS NULL) DESC, (status NOT IN ('won','lost')) DESC, created_at DESC LIMIT 1`, [agent.id, phone]);
    const status = ['connected', 'unanswered', 'busy', 'failed'].includes(b.status) ? b.status : 'failed';
    const row = await this.db.one(
      `INSERT INTO calls(org_id, user_id, lead_id, direction, phone_number, phone_norm, started_at, duration_sec, status, source, provider, provider_call_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'telephony',$10,$11)
       ON CONFLICT (provider, provider_call_id) DO UPDATE SET duration_sec = EXCLUDED.duration_sec, status = EXCLUDED.status
       RETURNING id, lead_id`,
      [agent.org_id, agent.id, lead?.id ?? null, b.direction === 'inbound' ? 'inbound' : 'outbound', b.customer_phone, phone, b.started_at,
        Number(b.duration_sec) || 0, status, provider, String(b.provider_call_id)]);
    await this.audit.log(agent.org_id, null, 'call.ingested', 'call', row.id, { provider, lead_id: row.lead_id });
    if (row.lead_id) await this.ai.verify(row.lead_id);
    return { ok: true, callId: row.id, leadId: row.lead_id };
  }

  /**
   * Body: { event_id, organizer_email, attendee_emails[], title, start, status: confirmed|cancelled,
   *         attendee_responses: { email: accepted|declined|tentative } }
   * A customer "accepted" response counts as client attendance confirmation evidence.
   */
  @Public()
  @Post('calendar/events')
  @HttpCode(200)
  async calendarEvent(@Body() b: any, @Headers('x-signature') sig: string, @Req() req: Request) {
    this.verify(req, sig, config.calendarWebhookSecret);
    const user = await this.db.one(`SELECT id, org_id FROM users WHERE lower(email) = lower($1) AND active`, [b.organizer_email ?? '']);
    if (!user) throw new BadRequestException('Unknown organizer');
    const emails: string[] = (b.attendee_emails ?? []).map((e: string) => e.toLowerCase());
    const lead = emails.length ? await this.db.one(`SELECT id, email_norm FROM leads WHERE assigned_to = $1 AND email_norm = ANY($2) ORDER BY created_at DESC LIMIT 1`, [user.id, emails]) : null;
    const accepted = lead && b.attendee_responses?.[lead.email_norm] === 'accepted';
    const existing = await this.db.one('SELECT id FROM meetings WHERE calendar_event_id = $1', [b.event_id]);
    let id: number;
    if (existing) {
      await this.db.query(`UPDATE meetings SET scheduled_at = $1, title = $2, status = CASE WHEN $3 = 'cancelled' THEN 'cancelled' ELSE status END,
                             client_confirmed = client_confirmed OR $4, confirmation_method = CASE WHEN $4 THEN 'calendar_accept' ELSE confirmation_method END WHERE id = $5`,
        [b.start, b.title, b.status, !!accepted, existing.id]);
      id = existing.id;
    } else {
      const row = await this.db.one(
        `INSERT INTO meetings(org_id, user_id, lead_id, title, mode, scheduled_at, status, client_confirmed, confirmation_method, calendar_event_id)
         VALUES ($1,$2,$3,$4,'video',$5,$6,$7,$8,$9) RETURNING id`,
        [user.org_id, user.id, lead?.id ?? null, b.title ?? 'Meeting', b.start, b.status === 'cancelled' ? 'cancelled' : 'scheduled', !!accepted, accepted ? 'calendar_accept' : null, b.event_id]);
      id = row.id;
    }
    await this.audit.log(user.org_id, null, 'meeting.synced', 'meeting', id, { event_id: b.event_id, accepted: !!accepted });
    if (lead) await this.ai.verify(lead.id);
    return { ok: true, meetingId: id };
  }
}
