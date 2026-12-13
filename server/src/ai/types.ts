export interface Segment {
  seq: number;
  conversationId?: number;
  speaker_role: 'rep' | 'client' | 'unknown';
  speaker_name?: string | null;
  start_sec: number;
  end_sec?: number | null;
  text: string;
}

/** A pointer into the transcript backing an AI statement. */
export interface Cite {
  seq: number;
  conversationId?: number;
  t: number;          // seconds from start
  speaker: string;
  quote: string;
}

export interface Finding {
  value: string;
  cites: Cite[];
}

export interface QualityCriterion {
  key: string;
  label: string;
  weight: number;     // configurable
  score: number;      // 0..100
  evidence: string;
}

export interface ConversationAnalysis {
  summary: string;
  painPoints: Finding[];
  requirements: Finding[];
  budget: Finding | null;
  budgetAmount: number | null;
  decisionMaker: Finding | null;
  timeline: Finding | null;
  competitors: Finding[];
  objections: Finding[];
  nextSteps: Finding[];
  productsMentioned: Finding[];
  interestLevel: 'high' | 'medium' | 'low' | 'none';
  interestEvidence: Finding[];
  negativeSignals: Finding[];
  purchaseIntent: number;           // 0..100
  opportunityStage: string;
  conversionProbability: number;    // 0..100
  genuineOpportunity: boolean;
  genuineReason: string;
  recommendedNextAction: string;
  quality: { score: number; criteria: QualityCriterion[] };
  talkRatio: { rep: number; client: number };
}

export interface QualityCriterionConfig { key: string; label: string; weight: number }

export const DEFAULT_QUALITY_CRITERIA: QualityCriterionConfig[] = [
  { key: 'discovery', label: 'Discovery questions asked', weight: 30 },
  { key: 'requirements', label: 'Requirement understanding (confirmed back to client)', weight: 25 },
  { key: 'next_step', label: 'Clear follow-up commitment', weight: 25 },
  { key: 'listening', label: 'Balanced talk ratio (client speaks ≥ 35%)', weight: 10 },
  { key: 'objections', label: 'Objections acknowledged and addressed', weight: 10 },
];

export const VERIFICATION_CLASSES = [
  'Verified Genuine Lead',
  'Likely Genuine Lead',
  'Needs Manager Review',
  'Insufficient Evidence',
  'Potentially Misreported Lead',
  'Duplicate Lead',
] as const;
export type VerificationClass = (typeof VERIFICATION_CLASSES)[number];
