# Database schema

Source of truth: [server/migrations/001_init.sql](../server/migrations/001_init.sql) (applied automatically at startup).

```
organizations 1─* teams 1─* users ─┬─* sessions
                     (manager_id)  ├─* leads (assigned_to, created_by) ─┬─* lead_changes
                                   │                                    ├─* lead_verifications
                                   │                                    ├─* calls ─────┐
                                   │                                    ├─* meetings ──┤
                                   │                                    ├─* follow_ups │
                                   │                                    └─* conversations ─* transcript_segments
                                   ├─* check_ins (→ meeting)
                                   ├─* daily_reports
                                   ├─* anomalies ─* review_items ─* review_notes
                                   ├─* alerts (recipient)
                                   └─* access_logs
audit_log (append-only, hash-chained)
```

| Table | Purpose | Key columns |
|---|---|---|
| organizations | Tenant + settings JSON (products, sources, competitors, quality criteria, retention) | `settings jsonb` |
| teams | Sales team, region, manager | `region`, `manager_id` |
| users | All roles | `role ∈ {super_admin, sales_manager, sales_rep, auditor}`, `mfa_secret`, `monitoring_ack_at` |
| sessions | Server-side sessions | `token_hash` (SHA-256), `expires_at`, `revoked_at` |
| leads | CRM lead | `code` (LD-1001), customer/contact fields, `contact_norm`/`email_norm` (dup match), `status` lifecycle, `budget`, `deal_value`, `revenue`, `verification_score`, `verification_class`, `review_status`, `duplicate_of`, `manager_comments` |
| lead_changes | Field-level change history | `field`, `old_value`, `new_value`, `user_id` |
| calls | Telephony + manual call log | `status ∈ {connected, unanswered, busy, failed}`, `duration_sec`, `source`, unique `(provider, provider_call_id)` |
| meetings | Calendar/CRM meetings | `status`, `client_confirmed`, `confirmation_method`, `calendar_event_id` |
| follow_ups | Follow-up tasks | `due_at`, `completed_at` |
| check_ins | Optional location check-in at meetings | `lat`, `lng`, `meeting_id` |
| daily_reports | Rep self-reported daily activity | claimed counts; unique `(user_id, report_date)` |
| conversations | Recording/transcript container | `consent_status`, `consent_method`, `audio_object_key`, `retention_until`, `analysis jsonb`, `quality_score` |
| transcript_segments | Diarised transcript | `seq`, `speaker_role ∈ {rep, client, unknown}`, `start_sec`, `text` |
| lead_verifications | Versioned verification results | `score`, `classification`, `factors`, `contradictions`, `citations`, `explanation`, `engine` |
| anomalies | Detected reporting patterns | `type`, `dedupe_key` (unique), `severity`, `confidence`, `evidence` |
| review_items | Manager review queue | `status ∈ {pending, approved, rejected, clarification_requested, escalated}`, `priority`, `clarification_response` |
| review_notes | Notes & decisions | `decision`, `note` |
| alerts | In-app notifications | `recipient_id`, `type`, `severity`, `entity_type/id`, `read_at` |
| access_logs | Who viewed/played conversations | `action ∈ {view_transcript, play_audio}` |
| audit_log | Immutable audit trail | `prev_hash`, `hash`; trigger forbids UPDATE/DELETE |

`verification_class` values: Verified Genuine Lead · Likely Genuine Lead · Needs Manager Review · Insufficient Evidence · Potentially Misreported Lead · Duplicate Lead.
