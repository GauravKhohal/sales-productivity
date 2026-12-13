# SalesRecon — Application Architecture

Sales productivity monitoring and AI lead-authenticity verification platform.

## 1. System overview

```
                ┌──────────────────────────── Browser (React SPA) ───────────────────────────┐
                │ Dashboard · Leads · Activity · Conversations · Review queue · Leaderboard │
                │ Alerts · Audit trail · Administration · Profile/MFA                        │
                └──────────────┬─────────────────────────────────────────────────────────────┘
                               │ HTTPS, httpOnly session cookie, X-Requested-With (CSRF)
┌──────────────────────────────▼──────────────────────────────────────────────────────────────┐
│ NestJS API (Node.js)                                                                         │
│  AuthGuard (session + RBAC)  ─  ScopeService (row-level visibility)                          │
│  ┌─────────┐ ┌────────┐ ┌────────────┐ ┌──────────────┐ ┌─────────┐ ┌───────────┐ ┌────────┐ │
│  │  Auth   │ │ Leads  │ │ Activities │ │Conversations │ │ Reviews │ │ Dashboard │ │ Admin  │ │
│  └─────────┘ └───┬────┘ └─────┬──────┘ └──────┬───────┘ └────┬────┘ └───────────┘ └────────┘ │
│                  ▼            ▼               ▼              │                               │
│        ┌──────────────────── AiService ───────────────────┐  │   AnomalyService (patterns)   │
│        │ transcript parser → analyser (rules | Claude)    │  │   ComplianceService (retention)│
│        │ verification engine (0-100, class, citations)    │  │   AuditService (hash chain)    │
│        └──────────────────────────────────────────────────┘  │   AlertService                 │
│  IntegrationsController ◀── signed webhooks: telephony / calendar                            │
└──────┬───────────────────────────────────┬──────────────────────────────────────┬────────────┘
       ▼                                   ▼                                      ▼
  PostgreSQL 15+                Encrypted object storage                 Claude API (optional)
  (PGlite embedded in dev)      AES-256-GCM envelope (local disk         structured extraction
                                 in dev; S3/GCS/Blob in prod)            with citations
```

## 2. Technology choices

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React 19 + Vite + React Router, Recharts | Responsive SPA; served by the API in production (single deployable) |
| Backend | Node.js + NestJS 12 (ESM, TypeScript) | Controllers per domain, shared services, global auth guard |
| Database | PostgreSQL | `DATABASE_URL` → real Postgres; unset → embedded PGlite (same SQL) for zero-setup dev |
| Audio storage | Encrypted object storage | AES-256-GCM per object; key from `STORAGE_ENCRYPTION_KEY` (KMS-managed in prod) |
| AI | Rules engine (default) + Claude (`claude-opus-5-5`) | Same output contract; Claude falls back to rules on any error/refusal |
| Speech-to-text | Adapter interface (`SttProvider`) | Plug in an approved diarising STT vendor; until then transcripts are uploaded |
| Integrations | HMAC-signed webhooks | Telephony call events, calendar events |
| Auth | Server-side sessions, scrypt passwords, TOTP MFA | RBAC via `@Roles`, row-level scope via `ScopeService` |

## 3. Core flows

### Lead submission → verification
1. Rep submits lead → normalised phone/email stored for duplicate matching.
2. `AiService.verify()` gathers evidence: conversations (+analysis), calls, meetings, follow-ups, duplicates, rep history.
3. `verifyLead()` (pure, deterministic) scores 10 factors (max 100), detects contradictions **only from client speech**, classifies, writes an explanation with transcript timestamps.
4. Result is versioned in `lead_verifications`; non-genuine classes open a `review_item` and alert the reviewer.
5. Any later evidence (call webhook, transcript, meeting confirmation, field edit) re-runs verification.

### Fairness safeguards (built into the engine)
- "Potentially Misreported Lead" requires a cited, high-severity contradiction from the client's own words.
- Missing recordings/short calls produce "Insufficient Evidence", explicitly worded as lack of evidence.
- Historical pattern can lower the score by at most 5 points and is disclosed.
- Every outcome is advisory; decisions need a human note; reps can respond to clarification requests.

### Conversation pipeline
Upload (consent required for audio) → encrypt & store → transcript (uploaded / STT adapter) → speaker roles (rep vs client) → analysis (requirements, budget, decision-maker, timeline, competitors, objections, intent, stage, probability, next action, quality score by configurable criteria) → lead re-verification.

### Anomaly detection (on events + every 6 h)
Leads without interactions · same customer resubmitted · meetings without corroboration · qualified without requirement · repeated discrepancies · activity spikes (> mean + 3σ) · daily report vs logs · missed follow-ups · data-quality issues. Each anomaly is deduplicated, carries evidence + confidence, and (where relevant) opens a review item.

## 4. Security & privacy
- Sessions: random 256-bit tokens, SHA-256 hashed at rest, httpOnly/SameSite=Lax/Secure cookies, revocation on password change/deactivation, sliding activity.
- CSRF: custom header required on all mutating requests. Login throttling (5 failures / 15 min).
- RBAC: Super Admin, Sales Manager (own teams), Sales Rep (own records), Auditor (org-wide, read + escalations).
- Data minimisation: Super Admins cannot read transcripts or review content; reps cannot play audio.
- Recording access: managers/auditors only; every view/play in `access_logs`; audit entry per playback.
- Encryption: TLS in transit (terminate at load balancer; HSTS on), AES-256-GCM at rest for audio, Postgres volume/disk encryption in prod.
- Retention: per-org `recordingRetentionDays`; scheduled purge deletes audio and logs it.
- Audit trail: `audit_log` is append-only (DB trigger blocks UPDATE/DELETE) and SHA-256 hash-chained; `/api/audit/verify` recomputes the chain.
- Employee transparency: monitoring notice must be acknowledged before first use (timestamp stored).
- Compliance: designed to support DPDP Act 2023 (notice, purpose limitation, retention, access rights) and Indian call-recording consent practice (IVR announcement / verbal consent). Have counsel confirm before go-live.

## 5. Production deployment path
1. Build container (`Dockerfile`) → push to registry.
2. Managed PostgreSQL (RDS / Cloud SQL / Azure PG) with encryption + PITR; set `DATABASE_URL`.
3. Replace local object storage with S3/GCS/Blob (implement `putObject/getObject/deleteObject` in `conversations/storage.ts`), keep the envelope encryption, key in KMS/Secrets Manager.
4. Secrets: `STORAGE_ENCRYPTION_KEY`, `TELEPHONY_WEBHOOK_SECRET`, `CALENDAR_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` (optional).
5. Run behind HTTPS load balancer; `NODE_ENV=production`.
6. Move the 6-hourly jobs to a scheduler/worker when running more than one replica.
7. Register STT provider and map your telephony vendor's webhook to `/api/integrations/telephony/:provider/calls`.
8. Observability: ship stdout logs; add metrics/tracing as required.

## 6. Delivery phases (status in this MVP)
| Phase | Scope | Status |
|---|---|---|
| 1 | Dashboard, users, leads, activity logging | Implemented |
| 2 | Telephony integration, authorised recording | Webhook + consented upload implemented; vendor adapter to configure |
| 3 | Transcription & lead authenticity | Analysis + verification implemented; STT vendor adapter to plug in |
| 4 | Manager review, audit trail, anomaly detection | Implemented |
| 5 | Advanced analytics, productivity scoring, reporting | Trends, leaderboard implemented; exports/scheduled reports next |
