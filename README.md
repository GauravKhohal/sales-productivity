# SalesRecon — Sales Productivity & Lead Verification Platform

Built from a sales-recon requirements document (not included in this repository). Monitors sales-team productivity, verifies that reported leads are backed by real customer interactions, analyses consented client conversations, and gives managers an evidence-based review queue with an immutable audit trail.

- **Frontend:** React + Vite (`web/`)
- **Backend:** Node.js + NestJS (`server/`)
- **Database:** PostgreSQL (embedded PGlite automatically in development, so no install needed)
- **AI:** explainable rules engine by default; Claude (`claude-opus-5-5`) for conversation analysis when an API key is set

Docs: [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [API](docs/API.md) · [User journeys](docs/USER_JOURNEYS.md) · [Wireframes](docs/WIREFRAMES.md)

## Quick start (local)

Requires Node.js 22+.

```bash
npm run setup        # installs server + web dependencies, builds both, seeds demo data
npm start            # http://localhost:4000
```

Demo accounts (password `Demo@12345`, or `SEED_PASSWORD` if set when seeding):

| Role | Email |
|---|---|
| Sales Manager (North) | rohan.mehta@vistaar.example |
| Sales Manager (West, has flagged patterns) | anjali.deshpande@vistaar.example |
| Sales Manager (South) | karthik.iyer@vistaar.example |
| Sales Rep | priya.sharma@vistaar.example, vikram.joshi@vistaar.example, arjun.reddy@vistaar.example … |
| Auditor | auditor@vistaar.example |
| Super Admin | admin@vistaar.example |

The demo organisation and people are fictional. The seed includes genuine leads, contradicted leads, duplicates, a lead-creation spike, uncorroborated meetings and over-reported daily reports, so every feature has data.

### Development (hot reload UI)
```bash
cd server && npm run dev        # API on :4000
cd web && npm run dev           # UI on :5173 (proxies /api)
```

### Reset data / run tests
```bash
cd server && npm run seed -- --reset
cd server && npm start & npm test      # 23 end-to-end API tests against a fresh seed
```

## Configuration (`server/.env`, see `server/.env.example`)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. Unset → embedded PGlite in `server/data/` |
| `STORAGE_ENCRYPTION_KEY` | 32-byte base64 key for recording encryption (required in production) |
| `ANTHROPIC_API_KEY` | Enables Claude conversation analysis (otherwise rules engine) |
| `AI_MODEL` | Claude model id (default `claude-opus-5-5`) |
| `TELEPHONY_WEBHOOK_SECRET`, `CALENDAR_WEBHOOK_SECRET` | HMAC secrets for integration webhooks |
| `STT_PROVIDER` | Name of a registered speech-to-text adapter |
| `SESSION_HOURS`, `PORT`, `NODE_ENV` | Session lifetime, port, production mode |

## Production
```bash
docker compose up --build     # app + PostgreSQL 16
docker compose exec app node dist/seed.js   # optional demo data
```
Then see "Production deployment path" in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (managed Postgres, cloud object storage, KMS key, HTTPS, scheduler, STT vendor, telephony mapping).

### Railway
`railway.json` builds the Dockerfile. On the app service set `NODE_ENV=production`, `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `STORAGE_ENCRYPTION_KEY`, `TELEPHONY_WEBHOOK_SECRET`, `CALENDAR_WEBHOOK_SECRET`, `DATA_DIR=/app/server/data` (with a volume mounted there) and `RAILWAY_RUN_UID=0` (so the app can write to the volume). For demo data, also set `SEED_ON_START=true` and a private `SEED_PASSWORD`; the seed runs at startup only while the database has no users.

## Compliance note
Recording requires documented client consent, employees must acknowledge a monitoring notice, recordings auto-expire, and AI results are advisory only. These controls are designed to support India's DPDP Act 2023 and call-recording consent practice. Have legal counsel review them before go-live.
