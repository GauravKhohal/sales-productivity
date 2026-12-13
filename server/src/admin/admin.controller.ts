import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Db } from '../db.js';
import { AuthUser, CurrentUser, Role, Roles, clientIp } from '../common/security.js';
import { AuditService, ScopeService } from '../common/services.js';
import { hashPassword, passwordPolicyError } from '../auth/crypto.js';
import { SettingsService } from '../ai/ai.service.js';
import { AnomalyService } from '../anomalies/anomaly.service.js';
import { ComplianceService } from './compliance.service.js';

const ROLES: Role[] = ['super_admin', 'sales_manager', 'sales_rep', 'auditor'];

@Controller()
export class AdminController {
  constructor(private db: Db, private audit: AuditService, private settings: SettingsService, private anomalies: AnomalyService,
    private compliance: ComplianceService, private scope: ScopeService) {}

  // ---------------- Users ----------------
  @Get('users')
  @Roles('super_admin', 'sales_manager', 'auditor')
  async users(@CurrentUser() u: AuthUser) {
    const ids = await this.scope.visibleUserIds(u);
    return this.db.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.team_id, t.name AS team, t.region, u.active, u.mfa_enabled, u.last_login_at, u.monitoring_ack_at, u.created_at
         FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.org_id = $1 AND ($2::int[] IS NULL OR u.id = ANY($2)) ORDER BY u.role, u.name`, [u.orgId, ids]);
  }

  @Post('users')
  @Roles('super_admin')
  async createUser(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (!b.name || !b.email || !ROLES.includes(b.role)) throw new BadRequestException('name, email and a valid role are required');
    const err = passwordPolicyError(b.password ?? '');
    if (err) throw new BadRequestException(err);
    const exists = await this.db.one('SELECT 1 FROM users WHERE email = $1', [b.email.toLowerCase()]);
    if (exists) throw new BadRequestException('Email already in use');
    const row = await this.db.one(
      `INSERT INTO users(org_id, team_id, name, email, phone, role, password_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, name, email, role, team_id, active`,
      [u.orgId, b.team_id || null, b.name, b.email.toLowerCase(), b.phone || null, b.role, hashPassword(b.password)]);
    await this.audit.log(u.orgId, u.id, 'user.created', 'user', row.id, { role: b.role, team_id: b.team_id }, clientIp(req));
    return row;
  }

  @Patch('users/:id')
  @Roles('super_admin')
  async updateUser(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req: Request) {
    const target = await this.db.one('SELECT * FROM users WHERE id = $1 AND org_id = $2', [id, u.orgId]);
    if (!target) throw new NotFoundException();
    if (id === u.id && (b.active === false || (b.role && b.role !== u.role))) throw new BadRequestException('You cannot deactivate or demote yourself');
    if (b.role && !ROLES.includes(b.role)) throw new BadRequestException('Invalid role');
    if (b.password) { const err = passwordPolicyError(b.password); if (err) throw new BadRequestException(err); }
    await this.db.query(
      `UPDATE users SET name = coalesce($1, name), role = coalesce($2, role), team_id = CASE WHEN $3::boolean THEN $4 ELSE team_id END,
              active = coalesce($5, active), phone = coalesce($6, phone), password_hash = coalesce($7, password_hash),
              mfa_enabled = CASE WHEN $8::boolean THEN false ELSE mfa_enabled END, mfa_secret = CASE WHEN $8::boolean THEN NULL ELSE mfa_secret END
        WHERE id = $9`,
      [b.name ?? null, b.role ?? null, 'team_id' in b, b.team_id || null, b.active ?? null, b.phone ?? null, b.password ? hashPassword(b.password) : null, !!b.resetMfa, id]);
    if (b.active === false || b.password || b.resetMfa) await this.db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
    const fields = Object.keys(b).filter((k) => k !== 'password');
    await this.audit.log(u.orgId, u.id, 'user.updated', 'user', id, { fields, passwordReset: !!b.password }, clientIp(req));
    return { ok: true };
  }

  // ---------------- Teams ----------------
  @Get('teams')
  async teams(@CurrentUser() u: AuthUser) {
    return this.db.query(
      `SELECT t.*, m.name AS manager_name, (SELECT count(*)::int FROM users x WHERE x.team_id = t.id AND x.role = 'sales_rep' AND x.active) AS members
         FROM teams t LEFT JOIN users m ON m.id = t.manager_id WHERE t.org_id = $1 ORDER BY t.name`, [u.orgId]);
  }

  @Post('teams')
  @Roles('super_admin')
  async createTeam(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    if (!b.name || !b.region) throw new BadRequestException('name and region are required');
    const row = await this.db.one('INSERT INTO teams(org_id, name, region, manager_id) VALUES ($1,$2,$3,$4) RETURNING *', [u.orgId, b.name, b.region, b.manager_id || null]);
    await this.audit.log(u.orgId, u.id, 'team.created', 'team', row.id, b, clientIp(req));
    return row;
  }

  @Patch('teams/:id')
  @Roles('super_admin')
  async updateTeam(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req: Request) {
    if (b.manager_id) {
      const m = await this.db.one('SELECT role FROM users WHERE id = $1 AND org_id = $2', [b.manager_id, u.orgId]);
      if (m?.role !== 'sales_manager') throw new BadRequestException('Manager must have the Sales Manager role');
    }
    await this.db.query('UPDATE teams SET name = coalesce($1, name), region = coalesce($2, region), manager_id = coalesce($3, manager_id) WHERE id = $4 AND org_id = $5',
      [b.name ?? null, b.region ?? null, b.manager_id ?? null, id, u.orgId]);
    await this.audit.log(u.orgId, u.id, 'team.updated', 'team', id, b, clientIp(req));
    return { ok: true };
  }

  // ---------------- Settings ----------------
  @Get('settings')
  async getSettings(@CurrentUser() u: AuthUser) {
    return this.settings.get(u.orgId);
  }

  @Put('settings')
  @Roles('super_admin')
  async putSettings(@CurrentUser() u: AuthUser, @Body() b: any, @Req() req: Request) {
    const allowed = ['products', 'competitors', 'leadSources', 'regions', 'qualityCriteria', 'recordingRetentionDays', 'requireCheckIn'];
    const patch = Object.fromEntries(Object.entries(b).filter(([k]) => allowed.includes(k)));
    if (patch.recordingRetentionDays !== undefined && (!(Number(patch.recordingRetentionDays) >= 1) || Number(patch.recordingRetentionDays) > 3650))
      throw new BadRequestException('Retention must be between 1 and 3650 days');
    if (patch.qualityCriteria && (!Array.isArray(patch.qualityCriteria) || (patch.qualityCriteria as any[]).some((c) => !c.key || !c.label || !(c.weight >= 0))))
      throw new BadRequestException('Each quality criterion needs key, label and a non-negative weight');
    const res = await this.settings.update(u.orgId, patch);
    await this.audit.log(u.orgId, u.id, 'settings.updated', 'organization', u.orgId, { keys: Object.keys(patch) }, clientIp(req));
    return res;
  }

  // ---------------- Audit & access logs ----------------
  @Get('audit')
  @Roles('super_admin', 'auditor', 'sales_manager')
  async auditLog(@CurrentUser() u: AuthUser, @Query() q: Record<string, string>) {
    const params: unknown[] = [u.orgId];
    const where = ['a.org_id = $1'];
    if (q.entityType) { params.push(q.entityType); where.push(`a.entity_type = $${params.length}`); }
    if (q.entityId) { params.push(q.entityId); where.push(`a.entity_id = $${params.length}`); }
    if (q.action) { params.push(q.action + '%'); where.push(`a.action LIKE $${params.length}`); }
    if (q.actorId) { params.push(Number(q.actorId)); where.push(`a.actor_id = $${params.length}`); }
    if (u.role === 'sales_manager') { params.push(await this.scope.visibleUserIds(u)); where.push(`a.actor_id = ANY($${params.length})`); }
    const limit = Math.min(500, Number(q.limit) || 200);
    return this.db.query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.ip, a.created_at, a.hash, a.prev_hash, us.name AS actor_name, us.role AS actor_role
         FROM audit_log a LEFT JOIN users us ON us.id = a.actor_id WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ${limit}`, params);
  }

  @Get('audit/verify')
  @Roles('super_admin', 'auditor')
  verifyAudit() {
    return this.audit.verifyChain();
  }

  @Get('access-logs')
  @Roles('super_admin', 'auditor')
  accessLogs(@CurrentUser() u: AuthUser) {
    return this.db.query(
      `SELECT a.*, us.name AS user_name, us.role FROM access_logs a JOIN users us ON us.id = a.user_id WHERE a.org_id = $1 ORDER BY a.id DESC LIMIT 300`, [u.orgId]);
  }

  // ---------------- Jobs ----------------
  @Post('jobs/anomaly-scan')
  @Roles('super_admin', 'sales_manager', 'auditor')
  @HttpCode(200)
  async scan(@CurrentUser() u: AuthUser, @Req() req: Request) {
    const r = await this.anomalies.runAll(u.orgId);
    await this.audit.log(u.orgId, u.id, 'job.anomaly_scan', 'organization', u.orgId, r, clientIp(req));
    return r;
  }

  @Post('jobs/retention')
  @Roles('super_admin')
  @HttpCode(200)
  async retention(@CurrentUser() u: AuthUser) {
    return this.compliance.purgeExpiredRecordings(u.orgId, u.id);
  }

  @Get('anomalies')
  @Roles('sales_manager', 'auditor')
  async anomaliesList(@CurrentUser() u: AuthUser) {
    const ids = await this.scope.visibleUserIds(u);
    return this.db.query(
      `SELECT a.*, us.name AS user_name, l.code AS lead_code FROM anomalies a LEFT JOIN users us ON us.id = a.user_id LEFT JOIN leads l ON l.id = a.lead_id
        WHERE a.org_id = $1 AND ($2::int[] IS NULL OR a.user_id = ANY($2)) ORDER BY a.detected_at DESC LIMIT 300`, [u.orgId, ids]);
  }

  // ---------------- Alerts ----------------
  @Get('alerts')
  alerts(@CurrentUser() u: AuthUser, @Query('unread') unread?: string) {
    return this.db.query(
      `SELECT * FROM alerts WHERE recipient_id = $1 ${unread === 'true' ? 'AND read_at IS NULL' : ''} ORDER BY created_at DESC LIMIT 200`, [u.id]);
  }

  @Post('alerts/:id/read')
  @HttpCode(200)
  async readAlert(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.db.query('UPDATE alerts SET read_at = now() WHERE id = $1 AND recipient_id = $2 AND read_at IS NULL', [id, u.id]);
    return { ok: true };
  }

  @Post('alerts/read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() u: AuthUser) {
    await this.db.query('UPDATE alerts SET read_at = now() WHERE recipient_id = $1 AND read_at IS NULL', [u.id]);
    return { ok: true };
  }
}
