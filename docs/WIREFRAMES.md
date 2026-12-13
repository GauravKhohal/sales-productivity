# UI wireframes

These were the layout targets; the implemented screens follow them.

## App shell
```
┌──────────────┬──────────────────────────────────────────────────────────────┐
│ SR SalesRecon│ Page title                                   [actions]       │
│ OVERVIEW     │ subtitle                                                     │
│  Dashboard   ├──────────────────────────────────────────────────────────────┤
│  Leaderboard │                                                              │
│ SALES        │                       page content                           │
│  Leads       │                                                              │
│  Activity    │                                                              │
│  Conversations                                                              │
│ VERIFICATION │                                                              │
│  Review queue│                                                              │
│  Audit trail │                                                              │
│ YOU          │                                                              │
│  Alerts (26) │                                                              │
│  Profile     │                                                              │
│ name · role  │                                                              │
│ [Sign out]   │                                                              │
└──────────────┴──────────────────────────────────────────────────────────────┘
(< 800px: sidebar becomes a slide-in menu; grids collapse to one column)
```

## Dashboard
```
[7D|30D|90D] [from] [to] [Daily|Weekly|Monthly] [Region▾] [Team▾] [Salesperson▾] [Source▾]
┌Reps┐┌Calls┐┌Conn/Unans┐┌Unique clients┐┌New leads ▬▬▬░┐┌Qualified/Rejected┐
┌Meetings┐┌Follow-up %┐┌Conversion┐┌Pipeline ₹┐┌Revenue ₹┐
┌ Call activity (stacked bars) ─────┐┌ Leads created (verified vs other) ─┐
┌ Meetings conducted ───────────────┐┌ Revenue ───────────────────────────┐
┌ Lead verification (h-bars) ┐┌ Pipeline by stage ┐┌ Lead sources table ┐
┌ Per-salesperson table: calls, connected, unique, leads, verified, flagged… ┐
```

## Lead detail
```
LD-1151 · Ritu Ghosh                                  [← Back] [Re-run verification]
[New][Contacted][■Qualified][Meeting][Proposal][Negotiation][Won]   45 ! Misreported  Review: Pending
Overview | Verification | Activity | Conversations | History & reviews
┌ Lead details (view/edit) ─────────┐ ┌ Move lead forward ─────────────┐
│ customer, contact, source, product│ │ [Move to Meeting Scheduled →]  │
│ requirements, budget, value…      │ │ [lost reason____] [Mark lost]  │
└───────────────────────────────────┘ ├ Verification summary ──────────┤
                                      │ explanation text…              │
```

## Review item (compare view)
```
Review #66  Potentially Misreported Lead (score 45)                ▲High  Pending
┌ What the salesperson submitted ───┐ ┌ AI verification ────────────────────────┐
│ status, product, requirements,    │ │ 45 ! Potentially Misreported            │
│ budget, calls, meetings, history  │ │ explanation…                            │
│                                   │ │ ⚠ interest: submitted "qualified"       │
│                                   │ │   evidence "not interested" [▶00:35]    │
│                                   │ │ factor bars (10)…  cited quotes…        │
└───────────────────────────────────┘ └─────────────────────────────────────────┘
┌ What the conversation shows ──────┐ ┌ Conversation analysis ──────────────────┐
│ Consent ✔  [▶ Listen (logged)]    │ │ intent, interest, probability, stage    │
│ 00:35 CLIENT  We are not … (hl)   │ │ requirements / budget / timeline …      │
└───────────────────────────────────┘ └─────────────────────────────────────────┘
┌ Notes & decisions ────────────────┐ ┌ Decision ───────────────────────────────┐
│ timeline of notes                 │ │ [note……………]                            │
│                                   │ │ [✔Approve][✖Reject][?Clarify][▲Escalate]│
```

## Leaderboard
```
Weights: ■Verified 25 ■Qualified 15 ■Meetings 15 ■Pipeline 10 ■Conv 10 ■Revenue 10 ■Quality 10 ■Follow-up 5
# | Salesperson | [stacked score breakdown bar] | Score | Verified | Qualified | Meetings | …
```
