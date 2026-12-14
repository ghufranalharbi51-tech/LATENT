import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateCompatibility, criteria, observationIds } from '../shared/compatibility.ts';
import { checkCaseInterpretation, hypothesisQuestion, missingPressureComparison, parseAnalysis, parseDecisionResponse, parseEngineeringReview, renderEvidenceReferences, summarizeDecisionObservation } from '../shared/decision-contract.ts';

const admitted = new Set(['case_egt', 'case_vibration']);
const documented = observationIds([
  { id: 'case_egt', source: 'training-record', value: '708 °C' },
  { id: 'case_vibration', source: 'training-record', value: '4.8 mm/s' },
  { id: 'case_history', source: 'training-record', value: '≈640 °C' },
  { id: 'benchmark_rul', source: 'model-prediction', value: '120 cycles' },
]);
const references = JSON.parse(readFileSync(new URL('../docs/phase4/final-refinement/mcda-reference.json', import.meta.url), 'utf8'));
function assessment(values, safety, refs = ['case_egt']) {
  return { safety, ratings: Object.fromEntries(criteria.map((key, index) => [key, {
    rating: values[index], reasoning: 'Compare the observation with the case record.', evidenceIds: refs,
  }])) };
}

test('educational reference proposals agree with the fixed rubric and abstention labels', () => {
  for (const { proposal, ratings, safety, expected, eligible = true } of references) {
    const result = calculateCompatibility(assessment(ratings, safety), admitted, documented, eligible);
    assert.equal(result?.score, expected, proposal);
  }
});

test('sensitivity and paraphrases exercise the matrix, without asserting model consistency', () => {
  const baseline = [3, 3, 3, 3];
  for (const [index, delta] of [10, 7.5, 3.75, 3.75].entries()) {
    const higher = baseline.map((value, key) => value + Number(key === index));
    assert.equal(calculateCompatibility(assessment(higher, 'no_known_conflict'), admitted, documented, true).score - 75, delta);
  }
  const a = assessment(baseline, 'no_known_conflict');
  const b = structuredClone(a);
  b.ratings.evidenceSupport.reasoning = 'Check the case record against the observation.';
  assert.equal(calculateCompatibility(a, admitted, documented, true).score, calculateCompatibility(b, admitted, documented, true).score);
});

test('unsupported references and model percentages are rejected, approximate or absent facts abstain', () => {
  assert.equal(calculateCompatibility(assessment([4, 4, 4, 4], 'no_known_conflict', ['untrusted']), admitted, documented, true), undefined);
  assert.equal(calculateCompatibility({ ...assessment([4, 4, 4, 4], 'no_known_conflict'), score: 100 }, admitted, documented, true), undefined);
  assert.equal(calculateCompatibility(assessment([4, 4, 4, 4], 'no_known_conflict', ['case_history']),
    new Set([...admitted, 'case_history']), documented, true).score, null);
  assert.equal(calculateCompatibility(assessment([4, 4, 5, 4], 'no_known_conflict'), admitted, documented, true), undefined);
  assert.equal(calculateCompatibility(assessment([4, 4, 4, 4], 'no_known_conflict', []), admitted, documented, true).score, null);
});

test('numerical claims use only cited server evidence references', () => {
  const evidence = [{ id: 'case_observation_1', source: 'training-record', label: 'EGT',
    value: '708 °C · Flight 120 · Example limit 680 °C · 28 °C above limit' }];
  const cited = new Set(['case_observation_1']);
  const result = { disposition: 'supported-for-review', intendedAction: 'Compare recorded EGT against the case limit.',
    rationale: 'EGT was [[case_observation_1]], exceeding its [[case_observation_1:limit]] limit by [[case_observation_1:margin]].',
    evidenceIds: ['case_observation_1'], missingInformation: [], reviewOptions: [] };
  assert.ok(parseAnalysis(result, cited));
  assert.equal(renderEvidenceReferences(result.rationale, evidence), 'EGT was 708 °C, exceeding its 680 °C limit by 28 °C.');
  assert.equal(summarizeDecisionObservation(evidence[0]), 'EGT was 708 °C, 28 °C above the 680 °C example limit.');
  assert.match(evidence[0].value, /Flight 120.*28 °C above limit/);
  assert.equal(hypothesisQuestion('[[case_observation_1]] Could the observation reflect a brief excursion?'), 'Could the observation reflect a brief excursion?');
  for (const rationale of ['[[untrusted]] supports the comparison.', '[[case_vibration]] supports the comparison.',
    'The reading was 720 degrees.', 'The reading was two hundred degrees.', '[[CASE_OBSERVATION_1]]', '[[case_observation_1', '[[case_observation_1:invalid]]']) {
    assert.equal(parseAnalysis({ ...result, rationale }, cited), undefined);
  }
});

test('a case citation cannot turn an approximate reading into an exceedance or prove duration', () => {
  const evidence = [
    { id: 'case_observation_1', source: 'training-record', label: 'EGT', value: '708 °C · Example limit 680 °C · 28 °C above limit' },
    { id: 'case_observation_3', source: 'training-record', label: 'EGT', value: '≈640 °C · Example limit 680 °C' },
  ];
  const assessment = { rationale: '[[case_observation_1]] and [[case_observation_3]] show EGT exceedances in different flight groups.' };
  assert.equal(checkCaseInterpretation(assessment, undefined, evidence), 'limit_comparison');
  assert.equal(checkCaseInterpretation({
    rationale: 'The pressure index exceeds the supplied example limit.', evidenceIds: ['case_observation_1'],
  }, undefined, evidence), 'unmeasured_signal');
  assert.equal(checkCaseInterpretation({
    rationale: '[[case_observation_1]] sustained high EGT suggests a possible thermal event.',
  }, undefined, evidence), 'unsupported_duration');
  assert.equal(checkCaseInterpretation({
    rationale: '[[case_observation_1]] [[case_observation_3]] EGT rise preceded vibration rise.',
  }, undefined, evidence), 'observation_order');
  assert.equal(checkCaseInterpretation({
    rationale: '[[case_observation_1]] shows an EGT exceedance, while [[case_observation_3]] is approximate history.',
  }, undefined, evidence), undefined);
});

test('case review rejects absent measures, inferred component faults, and resolution of Unsure', () => {
  const evidence = [
    { id: 'case_observation_1', source: 'training-record', label: 'EGT', value: '708 °C · Example limit 680 °C · 28 °C above limit' },
    { id: 'case_observation_2', source: 'training-record', label: 'VIB', value: '4.8 mm/s' },
    { id: 'case_inspection_1', source: 'training-record', label: 'Inspection', value: 'Inspection 1 · unsure · not verified' },
  ];
  const evidenceIds = evidence.map(({ id }) => id);
  for (const [rationale, issue] of [
    ['The vibration margin was [[case_observation_2:margin]].', 'measurement_reference'],
    ['The shared readings indicate a compressor fault.', 'component_attribution'],
    ['Both observations were elevated due to compressor surge.', 'component_attribution'],
    ['The vibration was due to fan blade imbalance.', 'component_attribution'],
    ['Both readings are from the same flight, indicating concurrent high values.', 'observation_order'],
    ['Independent EGT and VIB readings coincide, indicating possible engine upset.', 'observation_order'],
    ['Independent temperature reading agrees with EGT → sensor artifact.', 'reversed_corroboration'],
    ['Clarifies whether high exhaust is isolated to HPC.', 'component_attribution'],
    ['High EGT caused by a real thermal rise.', 'causal_attribution'],
    ['Pressure records can isolate a turbine or compressor problem.', 'component_attribution'],
    ['The Unsure outcome rules out a sensor fault.', 'inconclusive_inspection'],
    ['The readings cannot identify a turbine fault. The Unsure outcome remains unresolved.', undefined],
  ]) assert.equal(checkCaseInterpretation({ rationale, evidenceIds }, undefined, evidence), issue);
});

test('pressure comparison requires a pressure observation even when there is recorded vibration', () => {
  const readings = [{ id: 'case_observation_1', label: 'VIB', value: '4.97 mm/s' }];
  const action = 'Compare the pressure index with its documented example limit';
  assert.equal(missingPressureComparison(action, readings), true);
  assert.equal(missingPressureComparison('Compare vibration against its limit.', readings), false);
  assert.equal(missingPressureComparison(action, [...readings, { id: 'case_observation_2', label: 'PRESS', value: '6.4 psi' }]), false);
});

test('alternatives require separate details and reject repeated approaches', () => {
  const result = { intendedAction: 'Compare readings.', reviewOptions: ['Review time-aligned measurements'], evidenceIds: [] };
  const review = {
    hypotheses: [], readiness: 'Time base is unverified.', alternativeGap: '',
    alternativeNotes: ['Checks whether symptoms share an onset.'],
    alternativeNeeds: ['Synchronized traces from the same flight phase.'],
    alternativeLimits: ['Shared timing cannot identify the underlying cause.'],
  };
  assert.deepEqual(parseEngineeringReview(review, result), review);
  assert.equal(parseEngineeringReview({ ...review, alternativeNeeds: [] }, result), undefined);
  assert.equal(parseEngineeringReview(review, { ...result, reviewOptions: ['Compare readings'] }), undefined);
});

test('evidence alignment survives readiness gaps while operational scores remain excluded', () => {
  const base = { disposition: 'supported-for-review', intendedAction: 'Inspect the sensor.',
    rationale: 'Check the case observation.', evidenceIds: ['case_egt'], missingInformation: [], reviewOptions: [],
    evidence: [{ id: 'case_egt', source: 'training-record', label: 'Recorded EGT', value: '708 °C' }],
    repairEffect: 'unknown', compatibility: { primary: { ...assessment([3,3,3,3], 'no_known_conflict'), score: 75 }, alternatives: [] } };
  assert.equal(parseDecisionResponse(base)?.compatibility.primary.score, 75);
  const limited = { ...base, missingInformation: ['Further observation required'], compatibility: {
    ...base.compatibility, primary: { ...base.compatibility.primary, safety: 'unknown' },
  } };
  assert.equal(parseDecisionResponse(limited)?.compatibility.primary.score, 75);
  assert.equal(parseDecisionResponse({ ...base, evidence: [{ ...base.evidence[0], source: 'operational-record' }] }), undefined);
  const abstained = { ...base, missingInformation: ['Further observation required'],
    compatibility: { ...base.compatibility, primary: { ...base.compatibility.primary, score: null } } };
  assert.equal(parseDecisionResponse(abstained)?.compatibility.primary.score, null);
});
