import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import crypto from 'node:crypto';
import type { Request } from 'express';
import { Db } from '../db.js';
import { config } from '../config.js';

export type Role = 'super_admin' | 'sales_manager' | 'sales_rep' | 'auditor';

export interface AuthUser {
  id: number;
  orgId: number;
  teamId: number | null;
  name: string;
  email: string;
  role: Role;
  mfaEnabled: boolean;
  monitoringAck: boolean;
  sessionId: number;
}

export const SESSION_COOKIE = 'sp_session';
export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';

/** Route needs no session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route restricted to the given roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
/** Inject the signed-in user. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);

export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export function clientIp(req: Request) {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
}

/**
 * Global guard: resolves the server-side session from the httpOnly cookie,
 * enforces role metadata, and requires a custom header on state-changing
 * requests (CSRF defence in addition to SameSite cookies).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'sp-web') {
      throw new ForbiddenException('Missing X-Requested-With header');
    }

    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException('Not signed in');
    const row = await this.db.one(
      `SELECT s.id AS session_id, s.last_seen_at, u.id, u.org_id, u.team_id, u.name, u.email, u.role, u.mfa_enabled, u.monitoring_ack_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.active`,
      [hashToken(token)],
    );
    if (!row) throw new UnauthorizedException('Session expired');
    // Sliding activity timestamp (cheap: at most once a minute)
    if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
      await this.db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]);
    }
    req.user = {
      id: row.id, orgId: row.org_id, teamId: row.team_id, name: row.name, email: row.email,
      role: row.role, mfaEnabled: row.mfa_enabled, monitoringAck: !!row.monitoring_ack_at, sessionId: row.session_id,
    };

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(req.user.role)) throw new ForbiddenException('Your role cannot perform this action');
    return true;
  }
}

export const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: config.secureCookies,
  path: '/',
  maxAge: config.sessionHours * 3600 * 1000,
});
