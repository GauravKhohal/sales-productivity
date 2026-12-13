# API specification

Base path `/api`. JSON in/out. Authentication: `sp_session` httpOnly cookie from `POST /auth/login`. Every non-GET request must send `X-Requested-With: sp-web`. Errors: `{ statusCode, message }`.

Roles: **A** super_admin · **M** sales_manager · **R** sales_rep · **U** auditor. Row scope: R = own records, M = teams they manage, A/U = organisation.

## Auth
| Method | Path | Roles | Body / notes |
|---|---|---|---|
| POST | /auth/login | public | `{email, password, mfaCode?}` → `{ok}` or `{mfaRequired:true}`; 5 failures → 15 min lock |
| POST | /auth/logout | all | revokes session |
| GET | /auth/me | all | user, team, org, unreadAlerts |
| POST | /auth/acknowledge-monitoring | all | records monitoring-notice acknowledgement |
| POST | /auth/password | all | `{current, next}`; revokes other sessions |
| POST | /auth/mfa/setup · /mfa/enable · /mfa/disable | all | TOTP enrolment `{code}` |

## Leads
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /leads/meta | all | statuses, sources, products, reps in scope |
| GET | /leads | all | filters: `q, status, assignedTo, teamId, source, classification, reviewStatus, from, to, sort(created|score|value|followup), dir, page, pageSize` |
| POST | /leads | R, M | creates, runs verification + anomaly scan; returns lead + verification |
| GET | /leads/:id | scope | lead, latest + history of verifications, calls, meetings, follow-ups, conversations, change log, reviews |
| PATCH | /leads/:id | R, M | field edits with change log; lifecycle validation; `manager_comments`/`assigned_to` M only; re-verifies on key fields |
| POST | /leads/:id/verify | scope | re-run verification |

Lifecycle: `new → contacted → qualified → meeting_scheduled → proposal → negotiation → won | lost`. One stage at a time (managers may override). Qualifying requires requirements; `won` requires `revenue`; `lost` requires `lost_reason`.

## Activities
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /activities/feed · calls · meetings · follow-ups · daily-reports | scope | filters `userId, leadId, from, to`; follow-ups `open=true` |
| POST | /activities/calls | R, M | manual call log `{lead_id?, status, duration_sec, started_at, phone_number}` |
| POST | /activities/meetings | R, M | `{lead_id?, title, scheduled_at, mode}` |
| PATCH | /activities/meetings/:id | R, M | `{status, client_confirmed, confirmation_method}` — confirmation needs a method |
| POST | /activities/check-ins | R | `{meeting_id?, lead_id?, lat?, lng?, place}` |
| POST | /activities/follow-ups · /follow-ups/:id/complete | R, M | |
| POST | /activities/daily-reports | R | upsert per date; compared to logs |

## Conversations
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /conversations | R, M, U | list with analysis highlights |
| GET | /conversations/:id | R, M, U | transcript + analysis; access-logged (super admin excluded) |
| GET | /conversations/:id/audio | M, U | decrypted audio stream; consent required; access-logged + audited |
| POST | /conversations | R, M | multipart: `lead_id, source, occurred_at, call_id?, meeting_id?, consent_status, consent_method, transcript?` + files `audio?`, `transcriptFile?`. Audio rejected without consent |
| POST | /conversations/:id/transcript | R, M | attach/replace transcript, re-analyse |
| POST | /conversations/:id/analyze | R, M, U | re-run analysis + verification |
| DELETE | /conversations/:id/audio | M, A | delete recording (audited) |

Transcript format: `[mm:ss] Speaker (Name): text` lines, plain `Speaker: text`, or WebVTT with `<v Speaker>` tags.

## Reviews
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | /reviews | M, U, R(own) | `status=open|pending|…`, `priority`, `userId` |
| GET | /reviews/:id | scope | item, anomaly evidence, lead, verification, conversations + segments (not for R), notes, subject history |
| POST | /reviews/:id/decision | M, U | `{decision: approve|reject|clarify|escalate, note}` — note mandatory; escalated items closed by auditors; no self-review |
| POST | /reviews/:id/respond | R | answer clarification |
| POST | /reviews/:id/notes | M, U | note only |
| GET | /reviews/stats/discrepancies | M, U | per-rep review outcomes |

## Dashboard & leaderboard
| GET | /dashboard/filters | all | reps, teams, regions, sources in scope |
| GET | /dashboard | all | `from, to, userId, teamId, region, source, granularity(day|week|month)` → kpis, perRep, trend, sources, classifications, funnel |
| GET | /dashboard/leaderboard | all | weighted score (verified leads 25, qualified 15, meetings 15, pipeline 10, conversion 10, revenue 10, engagement quality 10, follow-up 5) — no call volume |

## Administration, audit, alerts
| GET/POST | /users · PATCH /users/:id | A (M/U read) | create, role, team, deactivate, reset password/MFA |
| GET/POST | /teams · PATCH /teams/:id | A | |
| GET/PUT | /settings | all / A | products, sources, competitors, qualityCriteria, recordingRetentionDays |
| GET | /audit | A, U, M(team) | filters `action, entityType, entityId, actorId` |
| GET | /audit/verify | A, U | hash-chain integrity |
| GET | /access-logs | A, U | |
| GET | /anomalies | M, U | |
| POST | /jobs/anomaly-scan | A, M, U | |
| POST | /jobs/retention | A | purge expired audio |
| GET | /alerts · POST /alerts/:id/read · /alerts/read-all | all | |

## Integration webhooks (HMAC: `X-Signature: sha256=<hex of raw body>`)
**POST /integrations/telephony/:provider/calls**
```json
{ "provider_call_id": "EX-123", "agent_email": "rep@co.in", "agent_phone": "+9198…", "customer_phone": "+91 98765 43210",
  "direction": "outbound", "started_at": "2026-12-13T10:00:00Z", "duration_sec": 420, "status": "connected" }
```
Idempotent on `(provider, provider_call_id)`; links to the rep's open, non-duplicate lead with that number and re-verifies it.

**POST /integrations/calendar/events**
```json
{ "event_id": "g-abc", "organizer_email": "rep@co.in", "attendee_emails": ["client@acme.in"], "title": "Demo",
  "start": "2026-12-15T05:30:00Z", "status": "confirmed", "attendee_responses": { "client@acme.in": "accepted" } }
```
A customer "accepted" response sets `client_confirmed` with method `calendar_accept`.

`GET /health` — public liveness/DB check.
