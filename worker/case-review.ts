import { calculateCompatibility, observationIds, type Rating } from '../shared/compatibility.ts';
import { parseReviewSelection, summarizeDecisionObservation, type DecisionResponse, type ReviewApproach, type ReviewSelection } from '../shared/decision-contract.ts';
import type { AnalysisInput } from './provider.ts';

export type CaseObservation = {
  id: string;
  sensor: string;
  flight: number | null;
  at: string | null;
  comparable: boolean;
  approximate: boolean;
};

type Approach = {
  id: ReviewApproach;
  title: string;
  question: string;
  relevance: string;
  needed: string;
  limit: string;
  evidenceIds: string[];
  ready: boolean;
};

function words(value: string) {
  return value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function channel(sensor: string) {
  const terms = words(sensor);
  if (terms.includes('egt') || terms.join(' ').includes('exhaust gas temperature')) return 'egt';
  if (terms.includes('vib') || terms.includes('vibration')) return 'vibration';
  return terms.includes('press') || terms.includes('pressure') ? 'pressure' : undefined;
}

export function prepareCaseReview(context: AnalysisInput['context'], proposal?: string) {
  const evidence = context.evidence;
  const records = (context.observations ?? []).filter(item => !item.approximate);
  const channels = new Set(records.map(item => item.sensor));
  const thermal = records.filter(item => channel(item.sensor) === 'egt');
  const vibration = records.filter(item => channel(item.sensor) === 'vibration');
  const pressure = records.filter(item => channel(item.sensor) === 'pressure');
  const comparisons = records.filter(item => item.comparable);
  const unsure = context.unsureInspectionIds ?? [];
  const timingUnknown = records.some(item => item.at === null);
  const findings = evidence.flatMap(item => summarizeDecisionObservation(item) ?? []).slice(0, 4);
  if (thermal.some(egt => egt.flight !== null && vibration.some(vib => vib.flight === egt.flight))) {
    findings.push('The EGT and vibration entries share a flight. Each has its own limit and units. A shared flight does not establish event order or a common cause.');
  }
  if (unsure.length) findings.push('The Unsure inspection remains unresolved. It favors neither a physical event nor a measurement error. Independent agreement would corroborate the reading.');
  const terms = words(proposal ?? '');
  const targets = new Set(terms.flatMap(term => channel(term) ?? []));
  const phrase = terms.join(' ');
  if (phrase.includes('exhaust gas temperature')) targets.add('egt');
  if (targets.has('pressure') && !pressure.length) findings.push('No documented pressure measurement is available for this case.');

  const approaches: Approach[] = [];
  if (comparisons.length) approaches.push({
    id: 'limits', title: 'Compare recorded readings with their own limits',
    question: 'Which readings cross their own documented limits under the recorded conditions?',
    relevance: 'Checks the threshold status of each documented reading separately.',
    needed: 'The recorded readings and their comparison limits are available.',
    limit: 'Snapshot comparisons do not establish duration, event order, or a common cause.',
    evidenceIds: comparisons.map(item => item.id), ready: true,
  });
  if (channels.size > 1) approaches.push({
    id: 'timing', title: 'Compare time-aligned observations',
    question: 'Do the readings change in the same time window and operating phase when aligned?',
    relevance: 'Checks whether the symptoms move together in a common time window.',
    needed: 'Time-aligned traces from the same flight and operating phase would be needed.',
    limit: 'A shared flight or time correlation cannot establish cause.',
    evidenceIds: records.map(item => item.id), ready: false,
  });
  if (records.length) approaches.push({
    id: 'baseline', title: 'Compare against a matched operating baseline',
    question: 'Does the recorded signal differ from comparable observations at the same operating phase?',
    relevance: 'Compares the magnitude or persistence of the recorded symptom across comparable conditions.',
    needed: 'Obtain calibrated historical readings with timestamps and comparable operating conditions, if available.',
    limit: 'An approximate historical snapshot cannot establish a calibrated trend.',
    evidenceIds: records.map(item => item.id), ready: false,
  });
  if (thermal.length || unsure.length) approaches.push({
    id: 'independent', title: 'Cross-check an independent temperature indication',
    question: 'Would a time-aligned independent measurement of the same quantity agree with the recorded temperature?',
    relevance: 'Independent agreement would corroborate the reading. Disagreement would leave a discrepancy to investigate.',
    needed: 'An independently sourced measurement of the same quantity, aligned to the same phase and time, would be needed.',
    limit: 'Agreement cannot identify the cause. No conclusion follows when the comparison record is absent.',
    evidenceIds: [...thermal.map(item => item.id), ...unsure], ready: false,
  });
  if (targets.has('pressure') || pressure.length) approaches.push({
    id: 'pressure', title: 'Compare measured pressure against its applicable limit',
    question: 'Is a measured pressure index and applicable limit available for the same operating conditions?',
    relevance: 'Tests the requested pressure comparison independently of the vibration reading.',
    needed: pressure.some(item => item.comparable)
      ? 'The recorded pressure and its own comparison limit are available.'
      : 'A documented pressure measurement and its applicable comparison limit are needed.',
    limit: 'Pressure alone cannot explain the vibration alert or identify the affected component.',
    evidenceIds: pressure.map(item => item.id), ready: pressure.some(item => item.comparable),
  });
  const benchmark = evidence.filter(item => item.source === 'simulator-reading' || item.source === 'model-prediction');
  if (!records.length && !unsure.length && benchmark.length) approaches.push({
    id: 'benchmark', title: 'Review the assigned simulation benchmark',
    question: 'How do the simulator observations describe the assigned benchmark case?',
    relevance: 'Provides simulation context for comparison.',
    needed: 'Use the available assigned simulator observations for this simulation review.',
    limit: 'Benchmark records do not corroborate case measurements or establish physical maintenance readiness.',
    evidenceIds: benchmark.slice(0, 4).map(item => item.id), ready: false,
  });
  const byId = new Map(approaches.map(item => [item.id, item]));
  const inspectionReview = terms.includes('inspect') || terms.includes('inspection') ||
    (terms.includes('investigate') && (terms.includes('sensor') || terms.includes('wiring')));
  const focusId = inspectionReview ? 'independent' : targets.has('pressure') ? 'pressure'
    : terms.includes('unsure') || terms.includes('artifact') || terms.includes('independent') ? 'independent'
    : terms.some(term => ['limit', 'limits', 'threshold', 'thresholds'].includes(term)) ? 'limits'
    : terms.some(term => ['onset', 'timing', 'simultaneous', 'correlate'].includes(term)) ? 'timing' : 'baseline';
  const focus = byId.get(focusId);
  const matched = records.filter(item => {
    const key = channel(item.sensor);
    return key !== undefined && targets.has(key);
  });
  const targetMissing = [...targets].some(key => !matched.some(item => channel(item.sensor) === key));
  const reviewAction = (inspectionReview || terms.some(term => ['compare', 'assess', 'review', 'evaluate', 'check', 'examine', 'investigate'].includes(term)))
    && !terms.some(term => ['replace', 'repair', 'dispatch', 'fly', 'overhaul', 'authorize'].includes(term));
  const matchedEvidence = focusId === 'limits' ? matched.filter(item => item.comparable) : matched;
  const primaryIds = focusId === 'independent' ? [...matched.map(item => item.id), ...unsure] : matchedEvidence.map(item => item.id);
  const feasible = Boolean(focus?.ready && !targetMissing && primaryIds.length)
    && (focusId !== 'limits' || matched.length === matchedEvidence.length);
  const scopeKnown = targets.size > 0 || (focusId === 'independent' && unsure.length > 0);
  const evidenceIds = new Set(evidence.map(item => item.id));
  const observed = observationIds(evidence);

  const pairedReview = targets.size > 1 && (phrase.includes('same flight') || terms.includes('correlate'));

  function rubric(ids: string[], ready: boolean, supported: boolean, clear: boolean, specific: boolean, paired = false) {
    const refs = ids.filter(id => observed.has(id)).slice(0, 3);
    const criterion = (rating: Rating, reasoning: string) => ({ rating, reasoning, evidenceIds: refs });
    return calculateCompatibility({
      safety: 'unknown',
      ratings: {
        evidenceSupport: criterion(supported ? ready ? 3 : 2 : 'unknown',
          supported ? ready ? 'Documented records support the stated comparison.' : 'Documented records support part of the review. A comparison record is still needed.'
            : clear && specific ? 'The investigation is understood. Applicable results or comparison records are needed.'
              : 'The records needed to assess this proposal are unavailable or the requested comparison is unclear.'),
        scenarioRelevance: criterion(specific ? 3 : 2,
          specific ? 'The review addresses a named case signal or the unresolved inspection.' : 'The review has only a broad relationship to the case.'),
        actionSpecificity: criterion(clear ? specific ? 4 : 3 : 2,
          clear ? 'The proposal identifies an investigation or record-review action.' : 'A specific desk-review action could not be determined from the proposal.'),
        prerequisites: criterion(ready ? timingUnknown && paired ? 3 : 4 : 1,
          ready ? timingUnknown && paired ? 'The limit comparisons are available. Event timing is unresolved.'
            : 'The supplied records support this desk comparison.' : 'Additional applicable records are needed to complete the proposed comparison.'),
      },
    }, evidenceIds, observed, context.kind === 'synthetic-training' && clear && supported)!;
  }

  const supported = reviewAction && !inspectionReview && scopeKnown && Boolean(focus) && !targetMissing && primaryIds.length > 0;
  const matrix = rubric(primaryIds, feasible, supported, reviewAction, scopeKnown, pairedReview);
  const selectionEvidence = new Map(approaches.map(item => [item.id, item.evidenceIds]));
  const offeredEvidence = new Set(approaches.flatMap(item => item.evidenceIds));
  const questionOrder = unsure.length ? ['independent', 'baseline', 'timing'] as const
    : ['timing', 'baseline', 'independent'] as const;
  const questions = [...new Set([targets.has('pressure') ? byId.get('pressure')?.question : undefined,
    ...questionOrder.map(id => byId.get(id)?.question)].flatMap(question => question ?? []))].slice(0, 2);
  const missingInformation = [
    ...(inspectionReview ? ['A documented result for the proposed inspection is needed. Case readings and general inspection outcomes do not establish the condition of the sensor or wiring.']
      : !feasible && focus ? [focus.needed] : []),
    ...(timingUnknown && channels.size > 1 ? [byId.get('timing')!.needed] : []),
  ];
  return {
    input: {
      approaches: approaches.map(({ id, title, relevance, needed, evidenceIds: ids }) => ({ id, title, relevance, needed, evidenceIds: ids })),
      evidence: evidence.filter(item => offeredEvidence.has(item.id)).map(({ id, label, source }) => ({ id, label, source })),
    },
    parse: (raw: unknown) => parseReviewSelection(raw, selectionEvidence),
    response(selection: ReviewSelection | undefined, code = 'invalid_ai_response'): DecisionResponse {
      const selected = selection?.alternatives.filter(id => id !== focus?.id).map(id => byId.get(id)!) ?? [];
      const ai = selection ? { status: 'available' as const, ...selection } : { status: 'unavailable' as const, code };
      const disposition = feasible && supported ? 'supported-for-review' : 'insufficient-evidence';
      return {
        caseReview: { ai, findings: findings.slice(0, 6), questions },
        disposition, evidence, repairEffect: 'unknown',
        evidenceIds: (supported ? primaryIds : records.map(item => item.id)).slice(0, 6),
        intendedAction: byId.get(selection?.focus ?? focusId)?.title ?? 'Review the available case records',
        rationale: matrix.ratings.evidenceSupport.reasoning,
        missingInformation: [...new Set(missingInformation)],
        reviewOptions: selected.map(item => item.title),
        compatibility: { primary: matrix, alternatives: selected.map(item => rubric(item.evidenceIds, item.ready, item.ready, true, true)) },
        engineering: {
          hypotheses: [],
          readiness: 'The case can support a review of its records. Maintenance readiness remains unresolved.',
          alternativeGap: selected.length ? '' : selection ? 'The AI selected no separate review approach.' : 'AI analysis is unavailable.',
          alternativeNotes: selected.map(item => item.relevance), alternativeNeeds: selected.map(item => item.needed),
          alternativeLimits: selected.map(item => item.limit),
        },
      };
    },
  };
}
