-- Sales Productivity & Lead Verification Platform — initial schema (PostgreSQL 15+)

CREATE TABLE IF NOT EXISTS organizations (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  timezone      TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  settings      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  id            SERIAL PRIMARY KEY,
  org_id        INT NOT NULL REFERENCES organizations(id),
  name          TEXT NOT NULL,
  region        TEXT NOT NULL,
  manager_id    INT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id              SERIAL PRIMARY KEY,
  org_id          INT NOT NULL REFERENCES organizations(id),
  team_id         INT REFERENCES teams(id),
  name            TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE,
  phone           TEXT,
  role            TEXT NOT NULL CHECK (role IN ('super_admin','sales_manager','sales_rep','auditor')),
  password_hash   TEXT NOT NULL,
  mfa_secret      TEXT,
  mfa_enabled     BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  monitoring_ack_at TIMESTAMPTZ,            -- employee acknowledged the monitoring notice
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE teams DROP CONSTRAINT IF EXISTS teams_manager_fk;
ALTER TABLE teams ADD CONSTRAINT teams_manager_fk FOREIGN KEY (manager_id) REFERENCES users(id);

CREATE TABLE IF NOT EXISTS sessions (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id),
  token_hash    TEXT NOT NULL UNIQUE,
  ip            TEXT,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS leads (
  id                    SERIAL PRIMARY KEY,
  code                  TEXT NOT NULL UNIQUE,          -- human readable Lead ID e.g. LD-1001
  org_id                INT NOT NULL REFERENCES organizations(id),
  customer_name         TEXT NOT NULL,
  company               TEXT,
  contact_number        TEXT,
  contact_norm          TEXT,                          -- normalised phone for duplicate detection
  email                 TEXT,
  email_norm            TEXT,
  lead_source           TEXT NOT NULL,
  assigned_to           INT NOT NULL REFERENCES users(id),
  created_by            INT NOT NULL REFERENCES users(id),
  product_interest      TEXT,
  requirements          TEXT,
  budget                NUMERIC(14,2),
  deal_value            NUMERIC(14,2),                 -- pipeline value
  revenue               NUMERIC(14,2),                 -- realised on Won
  expected_closure_date DATE,
  status                TEXT NOT NULL DEFAULT 'new' CHECK (status IN
                          ('new','contacted','qualified','meeting_scheduled','proposal','negotiation','won','lost')),
  lost_reason           TEXT,
  verification_score    INT,
  verification_class    TEXT,
  review_status         TEXT NOT NULL DEFAULT 'none' CHECK (review_status IN
                          ('none','pending','approved','rejected','clarification_requested','escalated')),
  next_follow_up_date   DATE,
  manager_comments      TEXT,
  duplicate_of          INT REFERENCES leads(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  qualified_at          TIMESTAMPTZ,
  closed_at             TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS leads_assigned_idx ON leads(assigned_to, created_at);
CREATE INDEX IF NOT EXISTS leads_contact_idx ON leads(contact_norm);
CREATE INDEX IF NOT EXISTS leads_email_idx ON leads(email_norm);

CREATE TABLE IF NOT EXISTS lead_changes (
  id          SERIAL PRIMARY KEY,
  lead_id     INT NOT NULL REFERENCES leads(id),
  user_id     INT REFERENCES users(id),
  field       TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_changes_lead_idx ON lead_changes(lead_id);

CREATE TABLE IF NOT EXISTS calls (
  id                SERIAL PRIMARY KEY,
  org_id            INT NOT NULL REFERENCES organizations(id),
  user_id           INT NOT NULL REFERENCES users(id),
  lead_id           INT REFERENCES leads(id),
  direction         TEXT NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound','inbound')),
  phone_number      TEXT,
  phone_norm        TEXT,
  started_at        TIMESTAMPTZ NOT NULL,
  duration_sec      INT NOT NULL DEFAULT 0,
  status            TEXT NOT NULL CHECK (status IN ('connected','unanswered','busy','failed')),
  source            TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','telephony')),
  provider          TEXT,
  provider_call_id  TEXT,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_call_id)
);
CREATE INDEX IF NOT EXISTS calls_user_idx ON calls(user_id, started_at);
CREATE INDEX IF NOT EXISTS calls_lead_idx ON calls(lead_id);

CREATE TABLE IF NOT EXISTS meetings (
  id                  SERIAL PRIMARY KEY,
  org_id              INT NOT NULL REFERENCES organizations(id),
  user_id             INT NOT NULL REFERENCES users(id),
  lead_id             INT REFERENCES leads(id),
  title               TEXT NOT NULL,
  mode                TEXT NOT NULL DEFAULT 'video' CHECK (mode IN ('in_person','video','phone')),
  scheduled_at        TIMESTAMPTZ NOT NULL,
  status              TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','conducted','cancelled','no_show')),
  client_confirmed    BOOLEAN NOT NULL DEFAULT false,
  confirmation_method TEXT,                 -- email_reply, calendar_accept, sms_otp, signature
  calendar_event_id   TEXT,
  location            TEXT,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meetings_user_idx ON meetings(user_id, scheduled_at);

CREATE TABLE IF NOT EXISTS follow_ups (
  id            SERIAL PRIMARY KEY,
  org_id        INT NOT NULL REFERENCES organizations(id),
  lead_id       INT NOT NULL REFERENCES leads(id),
  user_id       INT NOT NULL REFERENCES users(id),
  type          TEXT NOT NULL DEFAULT 'call' CHECK (type IN ('call','email','meeting','whatsapp','other')),
  due_at        TIMESTAMPTZ NOT NULL,
  completed_at  TIMESTAMPTZ,
  outcome       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS follow_ups_user_idx ON follow_ups(user_id, due_at);

CREATE TABLE IF NOT EXISTS check_ins (
  id          SERIAL PRIMARY KEY,
  org_id      INT NOT NULL REFERENCES organizations(id),
  user_id     INT NOT NULL REFERENCES users(id),
  lead_id     INT REFERENCES leads(id),
  meeting_id  INT REFERENCES meetings(id),
  place       TEXT,
  lat         DOUBLE PRECISION,
  lng         DOUBLE PRECISION,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_reports (
  id               SERIAL PRIMARY KEY,
  org_id           INT NOT NULL REFERENCES organizations(id),
  user_id          INT NOT NULL REFERENCES users(id),
  report_date      DATE NOT NULL,
  calls_claimed    INT NOT NULL DEFAULT 0,
  meetings_claimed INT NOT NULL DEFAULT 0,
  leads_claimed    INT NOT NULL DEFAULT 0,
  summary          TEXT,
  submitted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, report_date)
);

CREATE TABLE IF NOT EXISTS conversations (
  id                SERIAL PRIMARY KEY,
  org_id            INT NOT NULL REFERENCES organizations(id),
  user_id           INT NOT NULL REFERENCES users(id),
  lead_id           INT REFERENCES leads(id),
  call_id           INT REFERENCES calls(id),
  meeting_id        INT REFERENCES meetings(id),
  source            TEXT NOT NULL CHECK (source IN ('call_recording','meeting_upload','manual_transcript')),
  occurred_at       TIMESTAMPTZ NOT NULL,
  duration_sec      INT,
  consent_status    TEXT NOT NULL CHECK (consent_status IN ('obtained','not_obtained','not_required_no_audio')),
  consent_method    TEXT,                    -- ivr_announcement, verbal_on_record, written, meeting_banner
  consent_at        TIMESTAMPTZ,
  audio_object_key  TEXT,                    -- encrypted object in storage
  audio_mime        TEXT,
  audio_size        INT,
  audio_deleted_at  TIMESTAMPTZ,
  retention_until   DATE,
  transcript_status TEXT NOT NULL DEFAULT 'none' CHECK (transcript_status IN ('none','pending','completed','failed')),
  analysis          JSONB,
  analysis_engine   TEXT,
  quality_score     INT,
  summary           TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_lead_idx ON conversations(lead_id);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id               SERIAL PRIMARY KEY,
  conversation_id  INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq              INT NOT NULL,
  speaker_role     TEXT NOT NULL CHECK (speaker_role IN ('rep','client','unknown')),
  speaker_name     TEXT,
  start_sec        INT NOT NULL DEFAULT 0,
  end_sec          INT,
  text             TEXT NOT NULL,
  UNIQUE (conversation_id, seq)
);

CREATE TABLE IF NOT EXISTS lead_verifications (
  id              SERIAL PRIMARY KEY,
  lead_id         INT NOT NULL REFERENCES leads(id),
  score           INT NOT NULL,
  classification  TEXT NOT NULL,
  factors         JSONB NOT NULL,
  explanation     TEXT NOT NULL,
  citations       JSONB NOT NULL DEFAULT '[]'::jsonb,
  contradictions  JSONB NOT NULL DEFAULT '[]'::jsonb,
  engine          TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_verifications_lead_idx ON lead_verifications(lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS anomalies (
  id           SERIAL PRIMARY KEY,
  org_id       INT NOT NULL REFERENCES organizations(id),
  user_id      INT REFERENCES users(id),
  lead_id      INT REFERENCES leads(id),
  type         TEXT NOT NULL,
  dedupe_key   TEXT NOT NULL UNIQUE,
  severity     TEXT NOT NULL CHECK (severity IN ('low','medium','high')),
  confidence   INT NOT NULL,
  title        TEXT NOT NULL,
  evidence     JSONB NOT NULL DEFAULT '{}'::jsonb,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  detected_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_items (
  id           SERIAL PRIMARY KEY,
  org_id       INT NOT NULL REFERENCES organizations(id),
  lead_id      INT REFERENCES leads(id),
  anomaly_id   INT REFERENCES anomalies(id),
  subject_user_id INT REFERENCES users(id),
  reason       TEXT NOT NULL,
  priority     TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  confidence   INT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN
                 ('pending','approved','rejected','clarification_requested','escalated')),
  clarification_response TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at   TIMESTAMPTZ,
  decided_by   INT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS review_items_status_idx ON review_items(status);

CREATE TABLE IF NOT EXISTS review_notes (
  id              SERIAL PRIMARY KEY,
  review_item_id  INT NOT NULL REFERENCES review_items(id),
  user_id         INT NOT NULL REFERENCES users(id),
  decision        TEXT,
  note            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alerts (
  id           SERIAL PRIMARY KEY,
  org_id       INT NOT NULL REFERENCES organizations(id),
  recipient_id INT NOT NULL REFERENCES users(id),
  type         TEXT NOT NULL,
  severity     TEXT NOT NULL DEFAULT 'medium',
  title        TEXT NOT NULL,
  body         TEXT,
  entity_type  TEXT,
  entity_id    INT,
  read_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alerts_recipient_idx ON alerts(recipient_id, read_at);

CREATE TABLE IF NOT EXISTS access_logs (
  id             SERIAL PRIMARY KEY,
  org_id         INT NOT NULL,
  user_id        INT NOT NULL REFERENCES users(id),
  resource_type  TEXT NOT NULL,
  resource_id    INT NOT NULL,
  action         TEXT NOT NULL,
  ip             TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Immutable, hash-chained audit trail
CREATE TABLE IF NOT EXISTS audit_log (
  id           BIGSERIAL PRIMARY KEY,
  org_id       INT NOT NULL,
  actor_id     INT,
  action       TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    TEXT,
  details      JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip           TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  prev_hash    TEXT NOT NULL,
  hash         TEXT NOT NULL
);

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        TEXT PRIMARY KEY,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
