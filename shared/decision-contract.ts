import { calculateCompatibility, observationIds, type Compatibility } from './compatibility.ts';
import { containsUnsupportedClaim } from './decision-safety.ts';

export const decisionPath = '/api/maintenance-analysis';
export const maxProposalLength = 1600;

export const dispositions = ['supported-for-review', 'insufficient-evidence', 'unsupported-proposal'] as const;
export type Disposition = (typeof dispositions)[number];
export type DecisionMode = 'evaluate' | 'suggest';
export type DecisionRequest = { engineId: string; alertId?: string } & (
  { mode?: 'evaluate'; proposal: string } | { mode: 'suggest'; proposal?: never }
);
export type Evidence = { id: string; source: 'illustrative' | 'simulator-reading' | 'model-prediction' | 'training-record' | 'operational-record'; label: string; value: string };
export type ModelAnalysis = {
  disposition: Disposition;
  intendedAction: string;
  rationale: string;
  evidenceIds: string[];
  missingInformation: string[];
  reviewOptions: string[];
};
export type EngineeringReview = {
  hypotheses: string[];
  readiness: string;
  alternativeGap: string;
  alternativeNotes: string[];
  alternativeNeeds?: string[];
  alternativeLimits?: string[];
};
export const reviewApproaches = ['limits', 'timing', 'baseline', 'independent', 'pressure', 'benchmark'] as const;
export type ReviewApproach = typeof reviewApproaches[number];
export type ReviewSelection = { focus: ReviewApproach; evidenceIds: string[]; alternatives: ReviewApproach[] };
type CaseReview = {
  findings: string[];
  questions: string[];
  ai: ({ status: 'available' } & ReviewSelection) | { status: 'unavailable'; code: string };
};

export type DecisionResponse = ModelAnalysis & {
  caseReview?: CaseReview;
  engineering?: EngineeringReview;
  evidence: Evidence[];
  repairEffect: 'unknown';
  compatibility?: { primary: Compatibility; alternatives: Compatibility[] };
};

export function record(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : undefined;
}

const evidenceId = /^[a-z][a-z0-9_-]{0,48}$/;
const nonEmptyText = (input: unknown): input is string => typeof input === 'string' && !!input.trim();
const referencePattern = /\[\[([a-z][a-z0-9_-]{0,48})(?::(limit|margin))?\]\]/g;
const spelledMeasurement = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:[ -]+(?:and|point|zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand))*\s*(?:degrees?|percent|cycles?|kelvin|celsius|fahrenheit|millimet(?:er|re)s?|flights?)\b/iu;

function withoutReferences(text: string, allowed: ReadonlySet<string>): string | undefined {
  const references = [...text.matchAll(referencePattern)];
  if (references.some(match => !allowed.has(match[1]))) return;
  const prose = text.replace(referencePattern, ' evidence ');
  if (prose.includes('[[') || prose.includes(']]')) return;
  return prose;
}

function reviewText(value: unknown, allowed: ReadonlySet<string> = new Set()): value is string {
  if (!nonEmptyText(value) || value.length > 500) return false;
  const prose = withoutReferences(value, allowed);
  return prose !== undefined && !/[\p{Cc}\p{Cf}\p{N}]/u.test(prose)
    && !spelledMeasurement.test(prose) && !containsUnsupportedClaim(prose);
}

const observationId = /^case_observation_\d+$/;
const inspectionId = /^case_inspection_\d+$/;
const pressureChannel = /\bpress(?:ure)?\b/iu;

function hasCasePressure(evidence: readonly Evidence[]) {
  return evidence.some(item => observationId.test(item.id) && !item.value.startsWith('≈') && pressureChannel.test(item.label));
}

export function missingPressureComparison(action: string, evidence: readonly Evidence[]) {
  return evidence.some(item => observationId.test(item.id)) && !hasCasePressure(evidence) &&
    /\b(?:compare|check|assess|review|evaluate)\b[^.!?]{0,45}\bpressure(?: index| reading| measurement| value)?\b/iu.test(action);
}

function readingParts(item: Evidence) {
  const [reading, ...details] = item.value.split(' · ');
  const limit = details.map(value => /^(Example|Recorded) limit (.+)$/.exec(value)).find(Boolean);
  const margin = details.find(value => /^(?:at limit|.+ (?:above|below) limit)$/.test(value));
  return { reading, limit: limit?.[2], limitKind: limit?.[1]?.toLowerCase(), margin };
}

export function summarizeDecisionObservation(item: Evidence) {
  if (!observationId.test(item.id) || item.value.startsWith('≈')) return;
  const { reading, limit, limitKind, margin } = readingParts(item);
  if (!limit || !margin) return `The recorded ${item.label} was ${reading}.`;
  const comparison = margin === 'at limit' ? 'at' : margin.replace(/ limit$/, '');
  return `${item.label} was ${reading}, ${comparison} the ${limit} ${limitKind} limit.`;
}

// The evidence tab keeps the complete record. Prose inserts only the requested figure.
export function renderEvidenceReferences(text: string, evidence: readonly Evidence[]) {
  const byId = new Map(evidence.map(item => [item.id, item]));
  return text.replace(referencePattern, (_token, id: string, field?: 'limit' | 'margin') => {
    const item = byId.get(id);
    if (!item) return 'Evidence unavailable';
    if (observationId.test(id)) {
      const { reading, limit, margin } = readingParts(item);
      return (field === 'limit' ? limit : field === 'margin' ? margin?.replace(/ (?:above|below) limit$/, '') : reading) ?? 'Evidence unavailable';
    }
    if (field) return 'Evidence unavailable';
    if (inspectionId.test(id)) return item.value.split(' · ')[1] ?? item.value;
    return item.value;
  });
}

export function hypothesisQuestion(text: string) {
  return text.replace(/^(?:\[\[[a-z][a-z0-9_-]{0,48}\]\]\s+)+/, '');
}

export function parseEngineeringReview(
  value: unknown, result: ModelAnalysis,
  onReject?: (field: 'shape' | 'hypotheses' | 'readiness' | 'alternative_notes' | 'alternative_gap') => void,
): EngineeringReview | undefined {
  const reject = (field: Parameters<NonNullable<typeof onReject>>[0]) => {
    onReject?.(field);
    return undefined;
  };
  const input = record(value);
  if (!input) return reject('shape');
  const { hypotheses, readiness, alternativeGap, alternativeNotes, alternativeNeeds, alternativeLimits } = input;
  const hasDetails = alternativeNeeds !== undefined || alternativeLimits !== undefined;
  if (Object.keys(input).length !== (hasDetails ? 6 : 4)) return reject('shape');
  const cited = new Set(result.evidenceIds);
  if (!Array.isArray(hypotheses) || hypotheses.length > 2 ||
    !hypotheses.every(item => reviewText(item, cited) && [...item.matchAll(referencePattern)].length > 0)) return reject('hypotheses');
  if (!reviewText(readiness)) return reject('readiness');
  if (!Array.isArray(alternativeNotes) || alternativeNotes.length !== result.reviewOptions.length ||
    !alternativeNotes.every(item => reviewText(item, cited)) ||
    result.reviewOptions.some(option => /^(?:none|n\/?a|unavailable|no alternatives?)[.!]?$/iu.test(option.trim()))) return reject('alternative_notes');
  if (alternativeNotes.length ? alternativeGap !== '' : !reviewText(alternativeGap)) return reject('alternative_gap');
  if (hasDetails) {
    if (!Array.isArray(alternativeNeeds) || !Array.isArray(alternativeLimits) ||
      ![alternativeNeeds, alternativeLimits].every(items => items.length === result.reviewOptions.length && items.every(item => reviewText(item, cited)))) return reject('alternative_notes');
    const optionKey = (text: string) => text.toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();
    const options = result.reviewOptions.map(optionKey);
    if (new Set([optionKey(result.intendedAction), ...options]).size !== options.length + 1) return reject('alternative_notes');
    return { hypotheses, readiness, alternativeNotes, alternativeGap: alternativeGap as string, alternativeNeeds, alternativeLimits };
  }
  return { hypotheses, readiness, alternativeNotes, alternativeGap: alternativeGap as string };
}

export function checkCaseInterpretation(result: ModelAnalysis, engineering: EngineeringReview | undefined, evidence: readonly Evidence[]) {
  const caseRecords = new Map(evidence.filter(item => observationId.test(item.id) || inspectionId.test(item.id)).map(item => [item.id, item]));
  const texts = [result.rationale, ...(result.missingInformation ?? []), ...(result.reviewOptions ?? []),
    ...(engineering?.hypotheses ?? []), ...(engineering?.alternativeNotes ?? []),
    ...(engineering?.alternativeNeeds ?? []), ...(engineering?.alternativeLimits ?? []), ...(engineering ? [engineering.readiness] : [])];
  for (const text of texts) {
    for (const [, id, field] of text.matchAll(referencePattern)) {
      if (field && (!observationId.test(id) || !caseRecords.has(id) ||
        !readingParts(caseRecords.get(id)!)[field as 'limit' | 'margin'])) return 'measurement_reference';
    }
  }
  if (!caseRecords.size) return;
  for (const text of texts) {
    for (const clause of text.split(/[.!?;]\s+|\b(?:while|whereas|but)\b/iu)) {
      const references = [...clause.matchAll(referencePattern)];
      const values = references.flatMap(match => /^case_observation_/.test(match[1]) ? caseRecords.get(match[1])?.value ?? [] : []);
      const unsure = /\b(?:unsure|inconclusive inspection)\b/iu.test(clause) ||
        [...text.matchAll(referencePattern)].some(match => inspectionId.test(match[1]) && caseRecords.get(match[1])?.value.includes(' unsure · '));
      const prose = clause.replace(referencePattern, ' ');
      const pressureComparison = /\bpressure(?: (?:index|reading|measurement|value))?\s+(?:also\s+)?(?:exceeds?|breaches?|(?:is|was)\s+(?:above|below))\b/iu.test(prose);
      if (pressureComparison && !hasCasePressure(evidence.filter(item => result.evidenceIds.includes(item.id)))) return 'unmeasured_signal';
      const limited = /\b(?:cannot|does not|do not|did not|insufficient to|doesn't|not enough to|cannot by itself)\b/iu.test(prose);
      if (unsure && !limited &&
        /\b(?:indicates?|shows?|suggests?|supports?|rules? out|excludes?|confirms?)\s+(?:(?:an?|the|possible|potential|either)\s+)*(?:measurement (?:issue|error|bias)|sensor (?:error|fault|artifact)|thermal (?:fault|event)|a fault)\b/iu.test(prose)) return 'inconclusive_inspection';
      if (!limited &&
        /\b(?:(?:compressor|turbine|fan|bearing|shaft|injector|fuel nozzle|combustor)(?: blade)? (?:fault|failure|damage|imbalance|fouling|surge|stall)|(?:failed|damaged|faulty) (?:compressor|turbine|fan|bearing|shaft|injector|fuel nozzle|combustor))\b/iu.test(prose)) return 'component_attribution';
      if (!limited && /\b(?:indicat(?:e|es|ing)|show(?:s|ing)?|confirm(?:s|ing)?)\s+(?:(?:a|the) )?(?:concurrent|simultaneous)\b/iu.test(prose)) return 'observation_order';
      if (!limited && !/\b(?:could|might|whether|check if|test if)\b|[?؟？]/iu.test(prose) &&
        /\b(?:readings?|excursions?|observations?|signals?)\s+(?:coincide[sd]?|were simultaneous)\b/iu.test(prose)) return 'observation_order';
      if (!limited && /\b(?:agrees?|matches?)\b[^.!?]{0,45}(?:\b(?:indicates?|suggests?|supports?)\b|→)\s*(?:(?:a|an|the) )?(?:sensor|measurement) (?:artifact|error|bias)\b/iu.test(prose)) return 'reversed_corroboration';
      if (!limited && /\bisolat(?:e|es|ed|ing)\b[^.!?]{0,30}\b(?:[hl]p[ct]|compressor|turbine)\b/iu.test(prose)) return 'component_attribution';
      if (!limited && /\b(?:egt|temperature|vibration)\b[^,;?]{0,40}\b(?:caused by|due to)\b/iu.test(prose) &&
        !/\b(?:could|might|may|possibly|whether)\b/iu.test(prose)) return 'causal_attribution';
      if (!limited && /\bpressure\b[^.!?]{0,80}\b(?:isolate|pinpoint|identify|localize)\b[^.!?]{0,45}\b(?:compressor|turbine|component fault)\b/iu.test(prose)) return 'component_attribution';
      if (!values.length) continue;
      if (values.length > 1 && /\b(?:rise|increase|event|onset)\s+(?:preceded|followed|coincided with)\b/iu.test(prose)) return 'observation_order';
      if (/\b(?:show|record|document|indicate|establish)s?\s+(?:(?:an?|the|documented|recorded|egt|vibration|thermal)\s+)*(?:exceedances?|threshold breaches?)\b|\bexceeds?\s+(?:its |the |an? )?(?:example |documented |recorded )?limit\b/iu.test(prose)
        && values.some(value => !value.includes(' above limit'))) return 'limit_comparison';
      if (/\b(?:sustained|persistent|continuous|prolonged)\s+(?:(?:high|elevated)\s+)?(?:egt|temperature|vibration)\s+(?:suggests?|shows?|indicates?|was|is)\b/iu.test(prose)) return 'unsupported_duration';
    }
  }
}

export type AnalysisRejection = 'object_shape' | 'disposition' | 'intended_action' | 'rationale' |
  'evidence_ids' | 'missing_information' | 'review_options' | 'support_without_evidence' |
  'scope_evidence_conflict' | 'evidence_reference' | 'text_too_long' | 'text_numbers' | 'text_controls' | 'unsupported_claim';

export function parseAnalysis(
  input: unknown,
  allowedEvidence: Set<string>,
  onReject?: (reason: AnalysisRejection) => void,
): ModelAnalysis | undefined {
  const reject = (reason: AnalysisRejection): undefined => {
    onReject?.(reason);
    return undefined;
  };
  const result = record(input);
  if (!result || Object.keys(result).length !== 6) return reject('object_shape');
  const { disposition, intendedAction, rationale, evidenceIds, missingInformation, reviewOptions } = result;
  if (!dispositions.some(value => value === disposition)) return reject('disposition');
  if (!nonEmptyText(intendedAction)) return reject('intended_action');
  if (!nonEmptyText(rationale)) return reject('rationale');
  if (!Array.isArray(evidenceIds) || evidenceIds.length > 6
    || !evidenceIds.every(id => typeof id === 'string' && allowedEvidence.has(id))
    || new Set(evidenceIds).size !== evidenceIds.length) return reject('evidence_ids');
  if (!Array.isArray(missingInformation) || missingInformation.length > 4 || !missingInformation.every(nonEmptyText)) {
    return reject('missing_information');
  }
  if (!Array.isArray(reviewOptions) || reviewOptions.length > 4 || !reviewOptions.every(nonEmptyText)) {
    return reject('review_options');
  }
  if (disposition === 'supported-for-review' && evidenceIds.length === 0) return reject('support_without_evidence');
  if (disposition === 'unsupported-proposal' && (evidenceIds.length || missingInformation.length)) return reject('scope_evidence_conflict');
  if ([intendedAction, rationale, ...missingInformation, ...reviewOptions].some(text => text.length > 500)) return reject('text_too_long');
  const reasonProse = withoutReferences(rationale, new Set(evidenceIds));
  if (reasonProse === undefined || [intendedAction, ...missingInformation, ...reviewOptions].some(text => text.includes('[[') || text.includes(']]'))) {
    return reject('evidence_reference');
  }
  const narrative = [intendedAction, reasonProse, ...missingInformation, ...reviewOptions];
  if (narrative.some(text => /[\p{Cc}\p{Cf}]/u.test(text))) return reject('text_controls');
  if (narrative.some(text => /\p{N}/u.test(text) || spelledMeasurement.test(text))) return reject('text_numbers');
  if (narrative.some(containsUnsupportedClaim)) return reject('unsupported_claim');
  return { disposition: disposition as Disposition, intendedAction, rationale, evidenceIds, missingInformation, reviewOptions };
}

export function parseReviewSelection(value: unknown, approaches: ReadonlyMap<ReviewApproach, readonly string[]>): ReviewSelection | undefined {
  const choice = record(value);
  if (!choice || Object.keys(choice).length !== 3) return;
  const { focus, evidenceIds, alternatives } = choice;
  const knownApproach = (id: unknown): id is ReviewApproach => reviewApproaches.some(key => key === id) && approaches.has(id as ReviewApproach);
  if (!knownApproach(focus) || !Array.isArray(evidenceIds) || evidenceIds.length > 4 ||
    !evidenceIds.every(id => typeof id === 'string' && approaches.get(focus)?.includes(id)) ||
    new Set(evidenceIds).size !== evidenceIds.length ||
    !Array.isArray(alternatives) || alternatives.length > 2 || !alternatives.every(id => knownApproach(id) && id !== focus) ||
    new Set(alternatives).size !== alternatives.length) return;
  return { focus, evidenceIds, alternatives };
}

function parseCaseReview(value: unknown, ids: ReadonlySet<string>): CaseReview | undefined {
  const review = record(value);
  const ai = record(review?.ai);
  const findings = review?.findings;
  const questions = review?.questions;
  if (!review || Object.keys(review).length !== 3 || !ai ||
    !Array.isArray(findings) || findings.length > 6 || !findings.every(text => nonEmptyText(text) && text.length <= 300) ||
    !Array.isArray(questions) || questions.length > 3 || !questions.every(text => reviewText(text))) return;
  if (ai.status === 'unavailable' && Object.keys(ai).length === 2 && nonEmptyText(ai.code) && ai.code.length <= 60) {
    return { findings, questions, ai: { status: 'unavailable', code: ai.code } };
  }
  if (ai.status !== 'available') return;
  const { status: _status, ...selection } = ai;
  const parsed = parseReviewSelection(selection, new Map(reviewApproaches.map(key => [key, [...ids]])));
  if (parsed) return { findings, questions, ai: { status: 'available', ...parsed } };
}

export function parseDecisionResponse(input: unknown): DecisionResponse | undefined {
  const result = record(input);
  if (!result || Object.keys(result).length !== ((result.compatibility === undefined ? 8 : 9) + Number(result.engineering !== undefined) + Number(result.caseReview !== undefined)) || result.repairEffect !== 'unknown'
    || !Array.isArray(result.evidence) || result.evidence.length > (result.compatibility === undefined ? 14 : 32)) return;
  const evidence: Evidence[] = [];
  for (const raw of result.evidence) {
    const item = record(raw);
    if (!item || !['illustrative', 'simulator-reading', 'model-prediction', 'training-record', 'operational-record'].some(value => value === item.source)
      || typeof item.id !== 'string' || !evidenceId.test(item.id)
      || typeof item.label !== 'string' || item.label.length > 120
      || typeof item.value !== 'string' || item.value.length > 120) return;
    evidence.push(item as Evidence);
  }
  const { evidence: _evidence, repairEffect, compatibility, engineering: rawEngineering, caseReview: rawCaseReview, ...analysis } = result;
  const ids = new Set(evidence.map(item => item.id));
  if (ids.size !== evidence.length) return;
  const caseReview = rawCaseReview === undefined ? undefined : parseCaseReview(rawCaseReview, ids);
  if (rawCaseReview !== undefined && !caseReview) return;
  const validated = parseAnalysis(analysis, ids);
  if (!validated || (compatibility === undefined && validated.evidenceIds.length !== ids.size)) return;
  if (validated.disposition === 'supported-for-review' && !evidence.some(item => validated.evidenceIds.includes(item.id)
    && (item.source === 'operational-record' || item.source === 'simulator-reading' || item.source === 'model-prediction'
      || (item.source === 'training-record' && !item.value.startsWith('≈'))))) return;
  const engineering = rawEngineering === undefined ? undefined : parseEngineeringReview(rawEngineering, validated);
  if ((rawEngineering !== undefined && (!engineering || compatibility === undefined)) ||
    (!caseReview && checkCaseInterpretation(validated, engineering, evidence))) return;
  if (compatibility === undefined) return { ...validated, evidence, repairEffect };
  const matrix = record(compatibility);
  if (!matrix || Object.keys(matrix).length !== 2 || !Array.isArray(matrix.alternatives)
    || matrix.alternatives.length !== validated.reviewOptions.length) return;
  const numericalEligible = validated.disposition !== 'unsupported-proposal'
    && !evidence.some(item => item.source === 'operational-record');
  const parse = (raw: unknown) => {
    const item = record(raw);
    if (!item || !Object.prototype.hasOwnProperty.call(item, 'score')) return;
    const { score, ...assessment } = item;
    const checked = calculateCompatibility(assessment, ids, observationIds(evidence), numericalEligible);
    return checked && (score === null || score === checked.score) ? { ...checked, score: score as number | null } : undefined;
  };
  const primary = parse(matrix.primary);
  const alternatives = matrix.alternatives.map(parse);
  if (!primary || !alternatives.every((entry): entry is Compatibility => !!entry)) return;
  return { ...validated, evidence, repairEffect, compatibility: { primary, alternatives }, ...(engineering && { engineering }), ...(caseReview && { caseReview }) };
}
