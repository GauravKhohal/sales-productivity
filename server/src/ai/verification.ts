import type { Cite, ConversationAnalysis, VerificationClass } from './types.js';

/**
 * Lead authenticity scoring (0–100). Pure function: all inputs are passed in, so the
 * result is reproducible and can be re-run when evidence changes.
 *
 * Fairness rules baked in:
 *  - Missing recordings, short calls or AI confidence alone never yield "Potentially
 *    Misreported Lead"; that class requires an explicit contradiction found in a
 *    client conversation (with citations).
 *  - Historical patterns can lower the score by at most 5 points and are disclosed.
 *  - Every non-verified outcome is routed to a human reviewer; nothing is auto-actioned.
 */

export interface VerificationInput {
  lead: {
    id: number; status: string; customer_name: string; company: string | null; contact_number: string | null; email: string | null;
    product_interest: string | null; requirements: string | null; budget: number | null; expected_closure_date: string | null;
  };
  conversations: { id: number; consent_status: string; occurred_at: string; analysis: ConversationAnalysis | null; clientTurns: number }[];
  calls: { status: string; duration_sec: number; started_at: string }[];
  meetings: { status: string; client_confirmed: boolean; scheduled_at: string; title: string }[];
  followUps: { due_at: string; completed_at: string | null }[];
  duplicates: { id: number; code: string; assigned_name: string; created_at: string; match: string }[];
  repHistory: { total: number; flagged: number };
}

export interface Factor { key: string; label: string; points: number; max: number; detail: string }
export interface Contradiction { field: string; severity: 'medium' | 'high'; submitted: string; evidence: string; cites: Cite[] }

export interface VerificationResult {
  score: number;
  classification: VerificationClass;
  factors: Factor[];
  contradictions: Contradiction[];
  citations: Cite[];
  explanation: string;
  needsReview: boolean;
}

const STOP = new Set('the a an and or for to of in on with we our us is are be need needs want looking require required requirement system solution software for about that this from have has will can should must team company'.split(' '));
const tokens = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const overlap = (a: string, b: string) => { const A = tokens(a); let n = 0; for (const w of tokens(b)) if (A.has(w)) n++; return n; };
const ADVANCED = ['qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won'];

export function verifyLead(inp: VerificationInput): VerificationResult {
  const { lead } = inp;
  const factors: Factor[] = [];
  const contradictions: Contradiction[] = [];
  const citations: Cite[] = [];
  const analyses = inp.conversations.filter((c) => c.analysis && c.clientTurns > 0).map((c) => c.analysis!) as ConversationAnalysis[];
  const add = (key: string, label: string, points: number, max: number, detail: string) => factors.push({ key, label, points: Math.round(points), max, detail });

  // 1. Recorded conversation
  const withClient = inp.conversations.filter((c) => c.clientTurns > 0);
  add('conversation', 'Recorded / transcribed client conversation', withClient.length ? 25 : inp.conversations.length ? 10 : 0, 25,
    withClient.length ? `${withClient.length} conversation(s) with client speech (consent: ${[...new Set(withClient.map((c) => c.consent_status))].join(', ')})`
      : inp.conversations.length ? 'Conversation on file but no identifiable client speech' : 'No conversation recording or transcript linked');

  // 2. Calls
  const connected = inp.calls.filter((c) => c.status === 'connected');
  const talk = connected.reduce((a, c) => a + c.duration_sec, 0);
  add('calls', 'Call connection & duration', talk >= 300 ? 15 : talk >= 120 ? 10 : talk > 0 ? 5 : 0, 15,
    `${connected.length} connected / ${inp.calls.length} total call(s), ${Math.round(talk / 60)} min talk time`);

  // 3. Meetings
  const conducted = inp.meetings.filter((m) => m.status === 'conducted');
  const confirmed = conducted.filter((m) => m.client_confirmed);
  const scheduled = inp.meetings.filter((m) => m.status === 'scheduled');
  add('meetings', 'Meetings corroborated', confirmed.length ? 10 : conducted.length ? 5 : scheduled.length ? 3 : 0, 10,
    confirmed.length ? `${confirmed.length} meeting(s) conducted with client confirmation`
      : conducted.length ? `${conducted.length} meeting(s) marked conducted without client confirmation`
      : scheduled.length ? `${scheduled.length} meeting(s) scheduled` : 'No meetings');

  // 4. Identity / contact
  const phoneOk = /^[6-9]\d{9}$/.test((lead.contact_number ?? '').replace(/\D/g, '').slice(-10));
  const emailOk = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(lead.email ?? '');
  const freeMail = /@(gmail|yahoo|hotmail|outlook|rediffmail)\./i.test(lead.email ?? '');
  add('identity', 'Client identity & contact information', (phoneOk ? 4 : 0) + (emailOk ? (freeMail ? 2 : 3) : 0) + (lead.company ? 3 : 0), 10,
    [phoneOk ? 'valid mobile' : 'invalid/missing phone', emailOk ? (freeMail ? 'personal email' : 'business email') : 'no valid email', lead.company ? 'company given' : 'no company'].join(', '));

  // 5. Requirements corroboration
  const tReqs = analyses.flatMap((a) => [...a.requirements, ...a.painPoints]);
  const submittedReq = (lead.requirements ?? '').trim();
  let reqPts = 0; let reqDetail = '';
  if (submittedReq && tReqs.length) {
    const best = tReqs.map((r) => ({ r, n: overlap(submittedReq, r.value + ' ' + r.cites.map((c) => c.quote).join(' ')) })).sort((a, b) => b.n - a.n)[0];
    if (best.n >= 2) { reqPts = 15; reqDetail = `Submitted requirement matches client statement`; citations.push(...best.r.cites); }
    else { reqPts = 7; reqDetail = 'Client stated requirements, but they differ from the submitted text'; citations.push(...tReqs[0].cites); }
  } else if (submittedReq && analyses.length) { reqPts = 3; reqDetail = 'Submitted requirement not found in client conversation'; }
  else if (submittedReq) { reqPts = 4; reqDetail = 'Requirement submitted; no conversation to corroborate'; }
  else if (tReqs.length) { reqPts = 8; reqDetail = 'Client requirement in conversation, not captured on lead'; citations.push(...tReqs[0].cites); }
  else reqDetail = 'No documented customer requirement';
  add('requirements', 'Client requirements documented & corroborated', reqPts, 15, reqDetail);

  // 6. Interest
  const order = { high: 3, medium: 2, low: 1, none: 0 } as const;
  const bestA = analyses.slice().sort((a, b) => order[b.interestLevel] - order[a.interestLevel])[0];
  add('interest', 'Evidence of genuine interest', bestA ? ({ high: 10, medium: 7, low: 3, none: 0 } as const)[bestA.interestLevel] : 0, 10,
    bestA ? `Client interest ${bestA.interestLevel} (intent ${bestA.purchaseIntent}/100)` : 'No conversation evidence of interest');
  if (bestA?.interestEvidence[0]) citations.push(...bestA.interestEvidence[0].cites);

  // 7. Product discussed
  const prodHit = lead.product_interest && analyses.some((a) => a.productsMentioned.some((p) => p.value.toLowerCase() === lead.product_interest!.toLowerCase()));
  const otherProducts = [...new Set(analyses.flatMap((a) => a.productsMentioned.map((p) => p.value)))];
  add('product', 'Product / service discussed', prodHit ? 5 : 0, 5,
    prodHit ? `${lead.product_interest} discussed` : analyses.length ? `${lead.product_interest ?? 'Product'} not discussed${otherProducts.length ? ` (discussed: ${otherProducts.join(', ')})` : ''}` : 'No conversation');

  // 8. Timeline
  const tl = analyses.find((a) => a.timeline)?.timeline;
  add('timeline', 'Purchase timeline', tl ? 5 : lead.expected_closure_date ? 1 : 0, 5, tl ? `Client: "${tl.value}"` : lead.expected_closure_date ? 'Expected closure date entered by rep only' : 'No timeline');
  if (tl) citations.push(...tl.cites);

  // 9. Next action
  const ns = analyses.find((a) => a.nextSteps.length)?.nextSteps[0];
  const futureMeeting = scheduled.some((m) => new Date(m.scheduled_at) > new Date());
  const openFollowUp = inp.followUps.some((f) => !f.completed_at);
  add('next_action', 'Agreed next action', ns ? 5 : futureMeeting || openFollowUp ? 3 : 0, 5,
    ns ? `Agreed: "${ns.value}"` : futureMeeting ? 'Upcoming meeting scheduled' : openFollowUp ? 'Follow-up task open' : 'No agreed next action');
  if (ns) citations.push(...ns.cites);

  // 10. Historical reporting pattern (bounded, disclosed)
  const ratio = inp.repHistory.total >= 5 ? inp.repHistory.flagged / inp.repHistory.total : 0;
  const histPenalty = ratio > 0.3 ? -5 : 0;
  add('history', 'Historical reporting pattern (max −5)', histPenalty, 0,
    inp.repHistory.total >= 5 ? `${inp.repHistory.flagged} of ${inp.repHistory.total} leads in last 90 days were rejected or flagged` : 'Not enough history');

  // ---- Contradictions (conversation evidence only) ----
  for (const a of analyses) {
    if (a.negativeSignals.length) {
      contradictions.push({
        field: 'interest', severity: ADVANCED.includes(lead.status) || lead.status === 'new' ? 'high' : 'medium',
        submitted: `status "${lead.status}"`, evidence: `Client said: "${a.negativeSignals[0].value}"`, cites: a.negativeSignals[0].cites,
      });
    }
    if (lead.budget && a.budgetAmount && (a.budgetAmount < lead.budget * 0.5 || a.budgetAmount > lead.budget * 2)) {
      contradictions.push({ field: 'budget', severity: a.budgetAmount < lead.budget * 0.5 ? 'high' : 'medium',
        submitted: `₹${lead.budget.toLocaleString('en-IN')}`, evidence: `Client mentioned ₹${a.budgetAmount.toLocaleString('en-IN')}`, cites: a.budget?.cites ?? [] });
    }
    const noBudget = a.negativeSignals.find((n) => /budget|afford/i.test(n.value));
    if (lead.budget && noBudget) contradictions.push({ field: 'budget', severity: 'high', submitted: `₹${lead.budget.toLocaleString('en-IN')}`, evidence: `Client said: "${noBudget.value}"`, cites: noBudget.cites });
  }
  if (lead.product_interest && analyses.length && !prodHit && otherProducts.length) {
    contradictions.push({ field: 'product_interest', severity: 'medium', submitted: lead.product_interest, evidence: `Conversation discussed ${otherProducts.join(', ')}`,
      cites: analyses.flatMap((a) => a.productsMentioned.flatMap((p) => p.cites)).slice(0, 2) });
  }
  if (ADVANCED.includes(lead.status) && !submittedReq && !tReqs.length) {
    contradictions.push({ field: 'status', severity: 'medium', submitted: `Status "${lead.status}"`, evidence: 'No documented customer requirement anywhere', cites: [] });
  }
  // dedupe identical contradictions
  const seen = new Set<string>();
  const uniq = contradictions.filter((c) => { const k = c.field + c.evidence; if (seen.has(k)) return false; seen.add(k); return true; });

  // ---- Score & classification ----
  let score = factors.reduce((a, f) => a + f.points, 0);
  score -= uniq.filter((c) => c.severity === 'high').length * 15 + uniq.filter((c) => c.severity === 'medium').length * 5;
  score = Math.max(0, Math.min(100, score));

  const hasEvidence = withClient.length > 0 || connected.length > 0 || conducted.length > 0;
  const highContra = uniq.some((c) => c.severity === 'high' && c.cites.length > 0);
  let classification: VerificationClass;
  if (inp.duplicates.length) classification = 'Duplicate Lead';
  else if (highContra && score < 65) classification = 'Potentially Misreported Lead';
  else if (!hasEvidence) classification = 'Insufficient Evidence';
  else if (score >= 80 && !uniq.length) classification = 'Verified Genuine Lead';
  else if (score >= 65 && !highContra) classification = 'Likely Genuine Lead';
  else if (score >= 40 || uniq.length) classification = 'Needs Manager Review';
  else classification = 'Insufficient Evidence';

  // ---- Explanation ----
  const strong = factors.filter((f) => f.max && f.points >= f.max * 0.7).map((f) => f.label.toLowerCase());
  const weak = factors.filter((f) => f.max && f.points < f.max * 0.4).map((f) => f.label.toLowerCase());
  const parts: string[] = [];
  if (classification === 'Duplicate Lead') {
    const d = inp.duplicates[0];
    parts.push(`This contact matches existing lead ${d.code} (${d.match}) assigned to ${d.assigned_name}, created ${d.created_at.slice(0, 10)}.`);
  }
  parts.push(`Score ${score}/100.`);
  if (strong.length) parts.push(`Supported by: ${strong.join('; ')}.`);
  if (weak.length) parts.push(`Weak or missing: ${weak.join('; ')}.`);
  for (const c of uniq) parts.push(`Discrepancy in ${c.field}: submitted ${c.submitted}, but ${c.evidence}${c.cites[0] ? ` (at ${ts(c.cites[0].t)})` : ''}.`);
  if (!hasEvidence) parts.push('No connected call, conducted meeting or client conversation is linked yet — this is a lack of evidence, not evidence of misreporting.');
  if (histPenalty) parts.push('A small adjustment was applied for the historical reporting pattern; reviewers should weigh this lightly.');
  if (classification !== 'Verified Genuine Lead' && classification !== 'Likely Genuine Lead')
    parts.push('This assessment is advisory and requires manager review before any action is taken.');

  return {
    score, classification, factors, contradictions: uniq, explanation: parts.join(' '),
    citations: dedupeCites([...uniq.flatMap((c) => c.cites), ...citations]).slice(0, 8),
    needsReview: !['Verified Genuine Lead', 'Likely Genuine Lead'].includes(classification),
  };
}

const ts = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
function dedupeCites(cs: Cite[]) { const s = new Set<string>(); return cs.filter((c) => { const k = `${c.conversationId}:${c.seq}`; return s.has(k) ? false : (s.add(k), true); }); }
