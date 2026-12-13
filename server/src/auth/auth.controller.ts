import { BadRequestException, Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Db } from '../db.js';
import { config } from '../config.js';
import { AuditService } from '../common/services.js';
import { AuthUser, CurrentUser, Public, SESSION_COOKIE, clientIp, cookieOptions, hashToken } from '../common/security.js';
import { hashPassword, newTotpSecret, passwordPolicyError, randomToken, verifyPassword, verifyTotp } from './crypto.js';

const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

@Controller('auth')
export class AuthController {
  constructor(private db: Db, private audit: AuditService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { email?: string; password?: string; mfaCode?: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const email = (body.email ?? '').trim().toLowerCase();
    const key = `${email}|${clientIp(req)}`;
    const f = failures.get(key);
    if (f && f.count >= MAX_FAILURES && f.until > Date.now()) throw new UnauthorizedException('Too many failed attempts. Try again in 15 minutes.');

    const user = await this.db.one('SELECT * FROM users WHERE email = $1 AND active', [email]);
    if (!user || !verifyPassword(body.password ?? '', user.password_hash)) {
      const n = (f && f.until > Date.now() ? f.count : 0) + 1;
      failures.set(key, { count: n, until: Date.now() + LOCK_MS });
      if (user) await this.audit.log(user.org_id, user.id, 'auth.login_failed', 'user', user.id, {}, clientIp(req));
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.mfa_enabled) {
      if (!body.mfaCode) return { mfaRequired: true };
      if (!verifyTotp(user.mfa_secret, body.mfaCode)) {
        failures.set(key, { count: (f?.count ?? 0) + 1, until: Date.now() + LOCK_MS });
        throw new UnauthorizedException('Invalid authentication code');
      }
    }
    failures.delete(key);
    const token = randomToken();
    await this.db.query(
      `INSERT INTO sessions(user_id, token_hash, ip, user_agent, expires_at) VALUES ($1,$2,$3,$4, now() + ($5 || ' hours')::interval)`,
      [user.id, hashToken(token), clientIp(req), String(req.headers['user-agent'] ?? '').slice(0, 300), String(config.sessionHours)]);
    await this.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await this.audit.log(user.org_id, user.id, 'auth.login', 'user', user.id, { mfa: user.mfa_enabled }, clientIp(req));
    res.cookie(SESSION_COOKIE, token, cookieOptions());
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [u.sessionId]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const team = u.teamId ? await this.db.one('SELECT id, name, region FROM teams WHERE id = $1', [u.teamId]) : null;
    const org = await this.db.one('SELECT id, name FROM organizations WHERE id = $1', [u.orgId]);
    const unread = await this.db.one<{ n: number }>('SELECT count(*)::int AS n FROM alerts WHERE recipient_id = $1 AND read_at IS NULL', [u.id]);
    return { ...u, sessionId: undefined, team, org, unreadAlerts: unread?.n ?? 0 };
  }

  @Post('acknowledge-monitoring')
  @HttpCode(200)
  async ack(@CurrentUser() u: AuthUser, @Req() req: Request) {
    await this.db.query('UPDATE users SET monitoring_ack_at = now() WHERE id = $1', [u.id]);
    await this.audit.log(u.orgId, u.id, 'user.monitoring_acknowledged', 'user', u.id, {}, clientIp(req));
    return { ok: true };
  }

  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentUser() u: AuthUser, @Body() b: { current: string; next: string }, @Req() req: Request) {
    const row = await this.db.one('SELECT password_hash FROM users WHERE id = $1', [u.id]);
    if (!verifyPassword(b.current ?? '', row.password_hash)) throw new BadRequestException('Current password is incorrect');
    const err = passwordPolicyError(b.next ?? '');
    if (err) throw new BadRequestException(err);
    await this.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(b.next), u.id]);
    await this.db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [u.id, u.sessionId]);
    await this.audit.log(u.orgId, u.id, 'auth.password_changed', 'user', u.id, {}, clientIp(req));
    return { ok: true };
  }

  /** Step 1 of MFA enrolment: generate a secret (not active until confirmed). */
  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@CurrentUser() u: AuthUser) {
    if (u.mfaEnabled) throw new BadRequestException('MFA is already enabled');
    const secret = newTotpSecret();
    await this.db.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [secret, u.id]);
    const label = encodeURIComponent(`SalesRecon:${u.email}`);
    return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=SalesRecon&digits=6&period=30` };
  }

  @Post('mfa/enable')
  @HttpCode(200)
  async mfaEnable(@CurrentUser() u: AuthUser, @Body() b: { code: string }, @Req() req: Request) {
    const row = await this.db.one('SELECT mfa_secret FROM users WHERE id = $1', [u.id]);
    if (!row?.mfa_secret || !verifyTotp(row.mfa_secret, b.code)) throw new BadRequestException('Invalid code');
    await this.db.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [u.id]);
    await this.audit.log(u.orgId, u.id, 'auth.mfa_enabled', 'user', u.id, {}, clientIp(req));
    return { ok: true };
  }

  @Post('mfa/disable')
  @HttpCode(200)
  async mfaDisable(@CurrentUser() u: AuthUser, @Body() b: { code: string }, @Req() req: Request) {
    const row = await this.db.one('SELECT mfa_secret, mfa_enabled FROM users WHERE id = $1', [u.id]);
    if (!row.mfa_enabled || !verifyTotp(row.mfa_secret, b.code)) throw new BadRequestException('Invalid code');
    await this.db.query('UPDATE users SET mfa_enabled = false, mfa_secret = NULL WHERE id = $1', [u.id]);
    await this.audit.log(u.orgId, u.id, 'auth.mfa_disabled', 'user', u.id, {}, clientIp(req));
    return { ok: true };
  }
}
