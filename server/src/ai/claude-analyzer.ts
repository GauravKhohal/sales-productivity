import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { config } from '../config.js';
import type { AnalyzerOptions } from './heuristic-analyzer.js';
import { analyzeHeuristic } from './heuristic-analyzer.js';
import type { Cite, ConversationAnalysis, Finding, Segment } from './types.js';
import { DEFAULT_QUALITY_CRITERIA } from './types.js';

/**
 * Claude-backed conversation intelligence. Enabled when ANTHROPIC_API_KEY is set
 * (or AI_PROVIDER=claude with `ant auth login` credentials). Claude cites transcript
 * turns by their sequence number; we resolve those to timestamps/quotes ourselves so
 * citations always point at real transcript text. Any failure falls back to the
 * deterministic heuristic engine.
 */

const FindingZ = z.object({ value: z.string(), segments: z.array(z.number().int()) });
const AnalysisZ = z.object({
  summary: z.string(),
  painPoints: z.array(FindingZ),
  requirements: z.array(FindingZ),
  budget: FindingZ.nullable(),
  budgetAmountInr: z.number().nullable(),
  decisionMaker: FindingZ.nullable(),
  timeline: FindingZ.nullable(),
  competitors: z.array(FindingZ),
  objections: z.array(FindingZ),
  nextSteps: z.array(FindingZ),
  productsMentioned: z.array(FindingZ),
  interestLevel: z.enum(['high', 'medium', 'low', 'none']),
  interestEvidence: z.array(FindingZ),
  negativeSignals: z.array(FindingZ),
  purchaseIntent: z.number().int(),
  opportunityStage: z.string(),
  conversionProbability: z.number().int(),
  genuineOpportunity: z.boolean(),
  genuineReason: z.string(),
  recommendedNextAction: z.string(),
  qualityCriteria: z.array(z.object({ key: z.string(), score: z.number().int(), evidence: z.string() })),
});

const SYSTEM = `You analyse B2B sales conversations for a sales-productivity platform in India.
Extract only what the transcript supports. Every finding must list the transcript turn numbers ("segments") that support it; if nothing supports a field, return null or an empty list. Do not infer budget, timeline or decision-maker details that the client did not state.
Scores are integers 0-100. "genuineOpportunity" is true only when the client (not the salesperson) expresses a concrete need and real interest.
Amounts: convert lakh/crore to rupees in budgetAmountInr.`;

let client: Anthropic | null = null;

export async function analyzeWithClaude(segs: Segment[], opts: AnalyzerOptions): Promise<{ analysis: ConversationAnalysis; engine: string }> {
  const fallback = analyzeHeuristic(segs, opts);
  if (!config.anthropicEnabled || segs.length === 0) return { analysis: fallback, engine: 'heuristic-v1' };
  try {
    client ??= new Anthropic();
    const criteria = opts.criteria?.length ? opts.criteria : DEFAULT_QUALITY_CRITERIA;
    const transcript = segs.map((s) => `[${s.seq}] (${s.start_sec}s) ${s.speaker_role.toUpperCase()}: ${s.text}`).join('\n');
    const response = await client.beta.messages.parse({
      model: config.aiModel,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(AnalysisZ) },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: `Products we sell: ${opts.products.join(', ')}\nKnown competitors: ${(opts.competitors ?? []).join(', ') || 'any'}\n` +
          `Score these conversation-quality criteria (key: label): ${criteria.map((c) => `${c.key}: ${c.label}`).join('; ')}\n\nTranscript:\n${transcript}`,
      }],
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) return { analysis: fallback, engine: 'heuristic-v1' };
    const o = response.parsed_output;
    const bySeq = new Map(segs.map((s) => [s.seq, s]));
    const f = (x: z.infer<typeof FindingZ>): Finding => ({
      value: x.value,
      cites: x.segments.map((n) => bySeq.get(n)).filter((s): s is Segment => !!s)
        .map((s): Cite => ({ seq: s.seq, t: s.start_sec, speaker: s.speaker_role, quote: s.text.slice(0, 220) })),
    });
    const fl = (xs: z.infer<typeof FindingZ>[]) => xs.map(f).filter((x) => x.cites.length > 0);
    const fn = (x: z.infer<typeof FindingZ> | null) => (x ? f(x) : null);
    const qc = criteria.map((c) => {
      const got = o.qualityCriteria.find((q) => q.key === c.key);
      return { ...c, score: clamp(got?.score ?? 50), evidence: got?.evidence ?? 'Not assessed' };
    });
    const wsum = qc.reduce((a, c) => a + c.weight, 0) || 1;
    return {
      engine: `claude:${response.model}`,
      analysis: {
        summary: o.summary,
        painPoints: fl(o.painPoints), requirements: fl(o.requirements), budget: fn(o.budget), budgetAmount: o.budgetAmountInr,
        decisionMaker: fn(o.decisionMaker), timeline: fn(o.timeline), competitors: fl(o.competitors), objections: fl(o.objections),
        nextSteps: fl(o.nextSteps), productsMentioned: fl(o.productsMentioned), interestLevel: o.interestLevel,
        interestEvidence: fl(o.interestEvidence), negativeSignals: fl(o.negativeSignals), purchaseIntent: clamp(o.purchaseIntent),
        opportunityStage: o.opportunityStage, conversionProbability: clamp(o.conversionProbability),
        genuineOpportunity: o.genuineOpportunity, genuineReason: o.genuineReason, recommendedNextAction: o.recommendedNextAction,
        quality: { score: Math.round(qc.reduce((a, c) => a + c.score * c.weight, 0) / wsum), criteria: qc },
        talkRatio: fallback.talkRatio,
      },
    };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) console.error('[ai] Claude authentication failed; using heuristic engine');
    else if (err instanceof Anthropic.RateLimitError) console.error('[ai] Claude rate limited; using heuristic engine');
    else if (err instanceof Anthropic.APIError) console.error(`[ai] Claude API error ${err.status}; using heuristic engine`);
    else console.error('[ai] Claude analysis failed; using heuristic engine', err);
    return { analysis: fallback, engine: 'heuristic-v1' };
  }
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
