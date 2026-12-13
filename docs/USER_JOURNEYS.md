# User journeys

## Sales Representative — "Priya"
1. **First login** → reads and acknowledges the monitoring notice (what's recorded, who can access it, retention).
2. **Morning** → *Dashboard* shows her calls, leads, verified share, follow-up rate; *Activity › Open follow-ups* lists today's tasks.
3. **Calls a prospect** through the company telephony system (IVR announces recording). The call arrives via webhook and links to her lead automatically.
4. **Submits a lead** (*Leads › New lead*): customer, contact, source, product, requirement in the client's words, budget. The system verifies it instantly → e.g. *Insufficient Evidence* until a call/conversation is linked.
5. **Adds the conversation** (*Lead › Conversations › Add*): the consented recording plus the exported transcript. Analysis extracts requirements, budget and next steps. Verification rises to *Verified Genuine Lead* with transcript citations.
6. **Moves the lead** through the lifecycle (Contacted → Qualified needs a documented requirement), schedules a demo, marks the meeting conducted with client confirmation (calendar accept / email reply), optionally checks in at the client site.
7. **Clarification request** → alert → *My Reviews* → responds with context; the item returns to her manager.
8. **End of day** → submits a daily report; it's shown next to logged activity.

## Sales Manager — "Rohan"
1. *Dashboard* filtered by team/region/source/date: activity, conversion, pipeline, revenue, trends; per-rep table highlights flagged leads.
2. *Alerts* → "LD-1151: Potentially Misreported Lead".
3. *Review queue* (sorted escalated › pending, by priority) → opens item.
4. **Compare view**: left, what the rep submitted; right, the AI verification with factor breakdown and discrepancies. Clicking a citation jumps to the exact transcript turn (e.g. 00:35 client: "We are not interested right now"). Can play the recording (logged).
5. Decides with a mandatory note: approve, reject, request clarification, or escalate to auditor. Decision is written to the immutable audit trail; the rep is notified.
6. Pattern items (e.g. "8 leads in 7 days without supporting interaction", "meeting reported without corroboration") list the evidence and confidence; the manager checks the linked leads before acting.
7. *Leaderboard* to recognise performance based on verified outcomes rather than call volume.

## Auditor — "Sunita"
1. Receives escalations and high-priority alerts organisation-wide.
2. Reviews evidence, closes escalated items, adds compliance notes.
3. *Audit trail* → **Verify integrity** (hash chain); filters by action/entity; *Recording & transcript access* log shows who listened to what.
4. Tracks repeated discrepancies per salesperson in the review queue sidebar.

## Super Admin — "Kavita"
1. *Administration › Users & roles*: create users, assign roles/teams, set business phone (for telephony matching), deactivate, reset MFA/password.
2. *Teams*: create teams, set region and manager.
3. *Configuration*: products, lead sources, competitors, conversation-quality criteria and weights.
4. *Privacy & retention*: set recording retention, run the deletion job; monitoring-notice acknowledgement status per user.
5. Cannot read transcripts or review content (data minimisation).
