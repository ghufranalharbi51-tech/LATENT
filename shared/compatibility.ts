import { containsUnsupportedClaim } from './decision-safety.ts';

export const compatibilityWeights = { evidenceSupport: 40, scenarioRelevance: 30, actionSpecificity: 15, prerequisites: 15 } as const;
export const criterionNames = {
  evidenceSupport: 'Evidence support', scenarioRelevance: 'Scenario relevance',
  actionSpecificity: 'Action specificity', prerequisites: 'Review feasibility',
} as const;
export const criteria = Object.keys(compatibilityWeights) as (keyof typeof compatibilityWeights)[];
export type Rating = 0 | 1 | 2 | 3 | 4 | 'unknown';
type Criterion = { rating: Rating; reasoning: string; evidenceIds: string[] };
export type Compatibility = {
  safety: 'no_known_conflict' | 'conflict' | 'unknown';
  ratings: Record<(typeof criteria)[number], Criterion>;
  score: number | null;
};

export const scoringAnchors = {
  evidenceSupport: '0 contradicts observations, 1 indirect context, 2 some relevant observations, 3 applicable and consistent observations, 4 directly supported by corroborating observations.',
  scenarioRelevance: '0 outside case, 1 broad engine association, 2 addresses a possible case concern, 3 directly addresses the documented symptom, 4 targets the symptom and operating context.',
  actionSpecificity: '0 no action, 1 generic direction, 2 recognizable action or target, 3 clear action and target, 4 clear action, target, and result to check.',
  prerequisites: '0 supplied records make the proposed review impossible, 1 major comparison inputs missing, 2 partial review is possible, 3 review is possible with minor gaps, 4 supplied records suffice for the proposed evidence review.'
};

function object(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
}

type CompatibilityIssue = 'matrix_shape' | 'criterion_shape' | 'rating' | 'reasoning' | 'evidence_ids';

export function calculateCompatibility(
  input: unknown, evidence: ReadonlySet<string>, observed: ReadonlySet<string>, eligible: boolean,
  onInvalid?: (issue: CompatibilityIssue) => void,
): Compatibility | undefined {
  const invalid = (issue: CompatibilityIssue) => {
    onInvalid?.(issue);
    return undefined;
  };
  const raw = object(input);
  const ratings = object(raw?.ratings);
  if (!raw || Object.keys(raw).length !== 2 || !ratings || Object.keys(ratings).length !== criteria.length
    || (raw.safety !== 'no_known_conflict' && raw.safety !== 'conflict' && raw.safety !== 'unknown')) return invalid('matrix_shape');
  const output = {} as Compatibility['ratings'];
  let score = 0;
  let abstain = !eligible;
  for (const key of criteria) {
    const item = object(ratings[key]);
    if (!item || Object.keys(item).length !== 3) return invalid('criterion_shape');
    const { rating, reasoning, evidenceIds } = item;
    if (rating !== 'unknown' && (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 0 || rating > 4)) return invalid('rating');
    if (typeof reasoning !== 'string' || !reasoning.trim() || reasoning.length > 240
      || /[\p{Cc}\p{Cf}\p{N}]/u.test(reasoning) || containsUnsupportedClaim(reasoning)) return invalid('reasoning');
    if (!Array.isArray(evidenceIds) || evidenceIds.length > 3 || new Set(evidenceIds).size !== evidenceIds.length
      || !evidenceIds.every(id => typeof id === 'string' && evidence.has(id))) return invalid('evidence_ids');
    if (rating === 'unknown') abstain = true;
    else score += compatibilityWeights[key] * rating / 4;
    if (key === 'evidenceSupport' && !evidenceIds.some(id => observed.has(id))) abstain = true;
    output[key] = { rating: rating as Rating, reasoning, evidenceIds };
  }
  return { safety: raw.safety, ratings: output, score: abstain ? null : score };
}

export function observationIds(items: readonly { id: string; source: string; value: string }[]) {
  return new Set(items.filter(item => (item.source === 'operational-record' || item.source === 'training-record')
    && !item.value.startsWith('≈')).map(item => item.id));
}
