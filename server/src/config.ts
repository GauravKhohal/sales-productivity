import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (KEY=VALUE lines) so no extra dependency is needed.
const envFile = path.join(SERVER_ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dataDir = path.resolve(SERVER_ROOT, process.env.DATA_DIR ?? 'data');
fs.mkdirSync(dataDir, { recursive: true });

/** Storage encryption key: env in production, auto-generated key file for local dev. */
function storageKey(): Buffer {
  if (process.env.STORAGE_ENCRYPTION_KEY) {
    const k = Buffer.from(process.env.STORAGE_ENCRYPTION_KEY, 'base64');
    if (k.length !== 32) throw new Error('STORAGE_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
    return k;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('STORAGE_ENCRYPTION_KEY is required in production');
  const f = path.join(dataDir, 'dev-storage.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('base64'));
  return Buffer.from(fs.readFileSync(f, 'utf8'), 'base64');
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  production: process.env.NODE_ENV === 'production',
  /** Secure cookies + HSTS. Defaults to on in production; set COOKIE_SECURE=false only for local HTTP testing. */
  secureCookies: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL || '',
  dataDir,
  storageKey: storageKey(),
  sessionHours: Number(process.env.SESSION_HOURS ?? 12),
  anthropicEnabled: !!(process.env.ANTHROPIC_API_KEY || process.env.AI_PROVIDER === 'claude'),
  aiModel: process.env.AI_MODEL ?? 'claude-opus-5-5',
  telephonyWebhookSecret: process.env.TELEPHONY_WEBHOOK_SECRET ?? 'dev-telephony-secret',
  calendarWebhookSecret: process.env.CALENDAR_WEBHOOK_SECRET ?? 'dev-calendar-secret',
  webDist: path.resolve(SERVER_ROOT, '..', 'web', 'dist'),
};

if (config.production) {
  for (const k of ['TELEPHONY_WEBHOOK_SECRET', 'CALENDAR_WEBHOOK_SECRET'] as const) {
    if (!process.env[k] || process.env[k] === 'change-me') throw new Error(`${k} must be set to a strong secret in production`);
  }
}
