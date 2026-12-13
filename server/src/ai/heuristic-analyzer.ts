import type { Cite, ConversationAnalysis, Finding, QualityCriterionConfig, Segment } from './types.js';
import { DEFAULT_QUALITY_CRITERIA } from './types.js';

/**
 * Deterministic, explainable conversation analyser. Runs fully offline and is the
 * default engine; every extracted item carries transcript citations. The Claude
 * engine (claude-analyzer.ts) returns the same structure when configured.
 */

const P = {
  painPoints: /\b(problem|issue|struggl\w*|manual(ly)?|takes? (too )?long|delay\w*|losing|errors?|pain|frustrat\w*|headache|not able to|can't track|cannot track|spreadsheets?|downtime|breach\w*|complian\w*)\b/i,
  requirement: /\b(we need|we require|need (a|an|to)|looking for|we want|want (a|an|to)|must have|should (support|have|integrate)|requirement|require)\b/i,
  budget: /\b(budget|allocated|sanctioned|spend|afford|price range|cost us)\b/i,
  noBudget: /\b(no budget|don't have (a |the )?budget|do not have (a |the )?budget|budget is (not|zero)|can't afford|cannot afford)\b/i,
  decisionMakerSelf: /\b(i am the (owner|director|founder|decision[- ]maker|ceo|cfo|cto|head)|i (approve|sign off|take the decision|decide)|my decision|i'm the (owner|director|founder|decision[- ]maker|ceo|cfo|cto|head))\b/i,
  decisionMakerOther: /\b(check with|approval from|need to ask|discuss with|run it by|sign[- ]off from|consult) (my |our |the )?(boss|manager|director|md|ceo|cfo|cto|owner|partner|management|board|purchase team|procurement|finance)\b/i,
  timeline: /\b(this (week|month|quarter)|next (week|month|quarter|year)|within \d+ (days|weeks|months)|in \d+ (days|weeks|months)|by (january|february|march|april|may|june|july|august|september|october|november|december|end of|q[1-4]|diwali|year[- ]end)|before (the )?(financial year|march|year[- ]end|diwali)|immediately|asap|urgent\w*|q[1-4])\b/i,
  objection: /\b(too expensive|expensive|costly|price is (high|too)|cheaper|already (using|have)|not sure|concern\w*|worried|hesitant|not convinced|risk\w*|contract (with|lock)|discount)\b/i,
  nextStep: /\b(send (me |us |you )?(a |the )?(proposal|quote|quotation|deck|brochure|details|pricing)|schedule (a |the )?(demo|meeting|call|visit)|set up (a |the )?(demo|meeting|call)|call (you |me )?(back|next|on|tomorrow)|meet (on|next|tomorrow)|demo (on|next|tomorrow)|follow up|visit (on|next)|trial|pilot|share (the )?(proposal|quote))\b/i,
  positive: /\b(interested|sounds good|that works|great|let'?s (do|go|proceed|schedule)|we('d| would) like|keen|definitely|perfect|send (it|the proposal|the quote)|very useful|exactly what we need)\b/i,
  negative: /\b(not interested|no interest|don'?t call|do not call|wrong number|stop calling|remove (my|our) number|we('re| are) not looking|no requirement|no need|not (looking|planning)|already bought|just (browsing|checking)|maybe later|not now)\b/i,
  question: /\?\s*$|^(what|how|which|when|who|why|can you|could you|do you|are you|is there|tell me)\b/i,
  confirmBack: /\b(so (you|your team) (need|want|are looking)|if i understand|to summari[sz]e|just to confirm|let me confirm|so the requirement is)\b/i,
  objectionHandle: /\b(i understand|that'?s a fair|good question|we can (offer|provide|include)|roi|return on|payback|we also offer|flexible|emi|instal+ment)\b/i,
};

const COMPETITORS_DEFAULT = ['Salesforce', 'Zoho', 'SAP', 'Oracle', 'Tally', 'Freshworks', 'HubSpot', 'Microsoft Dynamics', 'Odoo', 'Darwinbox', 'Keka', 'greytHR', 'Quick Heal', 'Acronis'];

export interface AnalyzerOptions {
  products: string[];
  competitors?: string[];
  criteria?: QualityCriterionConfig[];
}

const cite = (s: Segment): Cite => ({ seq: s.seq, t: s.start_sec, speaker: s.speaker_role, quote: s.text.length > 220 ? s.text.slice(0, 217) + '…' : s.text });

function collect(segs: Segment[], re: RegExp, role?: Segment['speaker_role'], limit = 4): Finding[] {
  return segs.filter((s) => (!role || s.speaker_role === role) && re.test(s.text)).slice(0, limit).map((s) => ({ value: sentenceFor(s.text, re), cites: [cite(s)] }));
}

function sentenceFor(text: string, re: RegExp) {
  const sentences = text.split(/(?<=[.!?])\s+/);
  return (sentences.find((x) => re.test(x)) ?? text).trim();
}

/** Parses Indian & common currency expressions into rupees. */
export function parseAmount(text: string): number | null {
  const t = text.toLowerCase().replace(/,/g, '');
  const m = t.match(/(?:₹|rs\.?|inr|rupees)?\s*(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l\b|k\b|thousand|million|mn)?/g);
  if (!m) return null;
  let best: number | null = null;
  for (const token of m) {
    const mm = token.match(/(₹|rs\.?|inr|rupees)?\s*(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l\b|k\b|thousand|million|mn)?/);
    if (!mm) continue;
    const n = parseFloat(mm[2]);
    const unit = mm[3] ?? '';
    const hasCurrency = !!mm[1];
    let v = n;
    if (/^cr/.test(unit)) v = n * 1e7;
    else if (/^(lakh|lac|l)/.test(unit)) v = n * 1e5;
    else if (/^(k|thousand)/.test(unit)) v = n * 1e3;
    else if (/^(million|mn)/.test(unit)) v = n * 1e6;
    else if (!hasCurrency || n < 1000) continue; // bare small numbers are not budgets
    if (best == null || v > best) best = v;
  }
  return best;
}

export function analyzeHeuristic(segs: Segment[], opts: AnalyzerOptions): ConversationAnalysis {
  const client = segs.filter((s) => s.speaker_role === 'client');
  const rep = segs.filter((s) => s.speaker_role === 'rep');
  const words = (xs: Segment[]) => xs.reduce((a, s) => a + s.text.split(/\s+/).length, 0);
  const total = Math.max(1, words(segs));
  const talkRatio = { rep: Math.round((words(rep) / total) * 100), client: Math.round((words(client) / total) * 100) };

  const painPoints = collect(client, P.painPoints, undefined, 4);
  const requirements = collect(client.filter((s) => !P.negative.test(s.text) && !P.noBudget.test(s.text)), P.requirement, undefined, 5);

  // Budget: client statements with an amount near budget language, or explicit "no budget"
  let budget: Finding | null = null;
  let budgetAmount: number | null = null;
  for (const s of client) {
    const amt = parseAmount(s.text);
    if (amt && (P.budget.test(s.text) || /₹|rs\.?|inr|lakh|crore/i.test(s.text))) {
      budget = { value: sentenceFor(s.text, P.budget.test(s.text) ? P.budget : /\d/), cites: [cite(s)] };
      budgetAmount = amt;
      break;
    }
  }
  const noBudget = client.find((s) => P.noBudget.test(s.text));

  const dmSelf = client.find((s) => P.decisionMakerSelf.test(s.text));
  const dmOther = client.find((s) => P.decisionMakerOther.test(s.text));
  const decisionMaker: Finding | null = dmSelf
    ? { value: `Client is the decision-maker: "${sentenceFor(dmSelf.text, P.decisionMakerSelf)}"`, cites: [cite(dmSelf)] }
    : dmOther ? { value: `Decision requires another stakeholder: "${sentenceFor(dmOther.text, P.decisionMakerOther)}"`, cites: [cite(dmOther)] } : null;

  const tl = client.find((s) => P.timeline.test(s.text)); // only the client's own words count as a purchase timeline
  const timeline = tl ? { value: sentenceFor(tl.text, P.timeline), cites: [cite(tl)] } : null;

  const compList = opts.competitors?.length ? opts.competitors : COMPETITORS_DEFAULT;
  const competitors: Finding[] = [];
  for (const c of compList) {
    const s = segs.find((x) => new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(x.text));
    if (s) competitors.push({ value: c, cites: [cite(s)] });
  }
  const productsMentioned: Finding[] = [];
  for (const p of opts.products) {
    const keys = p.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const s = segs.find((x) => keys.some((k) => x.text.toLowerCase().includes(k)));
    if (s) productsMentioned.push({ value: p, cites: [cite(s)] });
  }

  const objections = collect(client, P.objection, undefined, 4);
  const nextSteps = collect(segs, P.nextStep, undefined, 3);
  const interestEvidence = collect(client, P.positive, undefined, 4);
  const negativeSignals = [
    ...collect(client, P.negative, undefined, 4),
    ...(noBudget ? [{ value: sentenceFor(noBudget.text, P.noBudget), cites: [cite(noBudget)] }] : []),
  ];

  // Purchase intent: weighted signals
  let intent = 20;
  intent += Math.min(30, interestEvidence.length * 10);
  intent += Math.min(15, requirements.length * 5);
  if (budget) intent += 10;
  if (timeline) intent += 10;
  if (nextSteps.length) intent += 10;
  if (dmSelf) intent += 5;
  intent -= Math.min(60, negativeSignals.length * 30);
  intent -= Math.min(10, objections.length * 3);
  if (client.length === 0) intent = 0;
  intent = clamp(intent);

  const interestLevel: ConversationAnalysis['interestLevel'] = intent >= 70 ? 'high' : intent >= 45 ? 'medium' : intent >= 20 ? 'low' : 'none';

  const stage = negativeSignals.length && intent < 30 ? 'Not a fit / disqualified'
    : nextSteps.some((n) => /proposal|quote|quotation|pricing/i.test(n.value)) ? 'Proposal requested'
    : nextSteps.some((n) => /demo|meeting|visit/i.test(n.value)) ? 'Meeting / demo scheduled'
    : requirements.length ? 'Qualified – requirements captured'
    : client.length ? 'Initial contact' : 'No client dialogue';

  const genuineOpportunity = intent >= 45 && requirements.length > 0 && negativeSignals.length === 0;
  const genuineReason = genuineOpportunity
    ? `Client stated ${requirements.length} requirement(s)${budget ? ', a budget' : ''}${timeline ? ', a timeline' : ''} and expressed interest.`
    : negativeSignals.length ? `Client expressed negative signals ("${negativeSignals[0].value}").`
    : client.length === 0 ? 'No client speech found in the transcript.'
    : 'Client did not state concrete requirements or clear interest.';

  const conversionProbability = clamp(Math.round(intent * 0.6 + (dmSelf ? 10 : 0) + (budget ? 10 : 0) + (timeline ? 5 : 0) - objections.length * 3));

  const recommendedNextAction = negativeSignals.length && intent < 30 ? 'Mark as not interested; do not pursue unless the client re-engages.'
    : !requirements.length ? 'Run a discovery call to capture concrete requirements before qualifying.'
    : !budget ? 'Confirm budget range and approval process.'
    : !dmSelf ? 'Identify and involve the decision-maker.'
    : nextSteps.length ? `Deliver on committed next step: ${nextSteps[0].value}`
    : 'Send a tailored proposal and book a follow-up meeting.';

  // Conversation quality (configurable weights)
  const criteria = (opts.criteria?.length ? opts.criteria : DEFAULT_QUALITY_CRITERIA).map((c) => {
    let score = 0; let evidence = '';
    switch (c.key) {
      case 'discovery': {
        const qs = rep.filter((s) => P.question.test(s.text.trim()) || s.text.includes('?')).length;
        score = clamp(qs * 25); evidence = `${qs} discovery question(s) asked by rep`; break;
      }
      case 'requirements': {
        const confirm = rep.find((s) => P.confirmBack.test(s.text));
        score = confirm ? 100 : requirements.length ? 50 : 0;
        evidence = confirm ? `Rep confirmed back at ${fmt(confirm.start_sec)}` : requirements.length ? 'Requirements stated but not confirmed back' : 'No requirements captured'; break;
      }
      case 'next_step': {
        score = nextSteps.length ? 100 : 0; evidence = nextSteps.length ? `Next step: ${nextSteps[0].value}` : 'No follow-up commitment'; break;
      }
      case 'listening': {
        score = talkRatio.client >= 35 ? 100 : talkRatio.client >= 20 ? 60 : 20; evidence = `Client spoke ${talkRatio.client}% of words`; break;
      }
      case 'objections': {
        if (!objections.length) { score = 100; evidence = 'No objections raised'; break; }
        const handled = rep.some((s) => P.objectionHandle.test(s.text));
        score = handled ? 100 : 30; evidence = handled ? 'Objection acknowledged/addressed' : 'Objection raised but not addressed'; break;
      }
      default: score = 50; evidence = 'Custom criterion – scored neutral by heuristic engine';
    }
    return { ...c, score, evidence };
  });
  const wsum = criteria.reduce((a, c) => a + c.weight, 0) || 1;
  const qualityScore = Math.round(criteria.reduce((a, c) => a + c.score * c.weight, 0) / wsum);

  const summaryParts = [
    client.length ? `${segs.length}-turn conversation; client interest ${interestLevel}.` : 'Transcript contains no identifiable client speech.',
    requirements.length ? `Requirements: ${requirements.map((r) => r.value).slice(0, 2).join(' / ')}.` : '',
    budget ? `Budget mentioned (${budgetAmount ? '₹' + budgetAmount.toLocaleString('en-IN') : budget.value}).` : '',
    timeline ? `Timeline: ${timeline.value}.` : '',
    objections.length ? `Objections: ${objections.map((o) => o.value).slice(0, 2).join(' / ')}.` : '',
    nextSteps.length ? `Next step: ${nextSteps[0].value}.` : 'No agreed next step.',
  ];

  return {
    summary: summaryParts.filter(Boolean).join(' '),
    painPoints, requirements, budget, budgetAmount, decisionMaker, timeline, competitors, objections, nextSteps,
    productsMentioned, interestLevel, interestEvidence, negativeSignals, purchaseIntent: intent, opportunityStage: stage,
    conversionProbability, genuineOpportunity, genuineReason, recommendedNextAction,
    quality: { score: qualityScore, criteria }, talkRatio,
  };
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
