import assert from 'node:assert/strict';
import test from 'node:test';
import { readWorkspaceSnapshot } from '../shared/operational-contract.ts';
import { engineUnit } from '../src/fleet.ts';
import { flightEvidence, summarizeAlerts } from '../src/fleet-operations/metrics.ts';
import { archiveStatusLabels, describeMatch, findArchiveCases, emptyFilters } from '../src/investigation-archive/archive.ts';
import { operationalExperience, supervisoryActivity, toWorkspaceFleet, workspaceArchive, workspaceContext } from '../src/workspaceData.ts';
import { exampleProposal } from '../src/decision-assistant/exampleProposal.ts';
import { workspaceDecisionContext } from '../worker/workspace-decision.ts';
import { prepareCaseReview } from '../worker/case-review.ts';
import { parseDecisionResponse } from '../shared/decision-contract.ts';
import { supportsReview } from '../worker/provider.ts';
import { mappedSimulationCase, unresolvedHighPriority } from '../shared/unified-simulation.ts';
import { fixtureCase, fixtureWorkspace, trainingSnapshot } from './workspace-fixture.mjs';

test('the fleet counts each measured exceedance once and preserves missing mappings', () => {
  const data = trainingSnapshot();
  data.engines = [...data.engines, { id: 'ENG-004', identity: 'fictional', benchmark: null }];
  data.cases = [...data.cases, { ...fixtureCase, id: 'ALT-004', engineId: 'ENG-004', category: 'pressure',
    observations: [{ ...fixtureCase.observations[0], sensor: 'PRESSURE_INDEX', value: 1.07, limit: 1.04, kind: 'observed_demo' },
      { ...fixtureCase.observations[0], id: 'E-2', value: 900, kind: 'approximate_history' },
      { ...fixtureCase.observations[0], id: 'E-3', value: 950, limit: null, kind: 'observed_demo' }] }];
  assert.ok(readWorkspaceSnapshot(data));
  const { engines, alerts } = toWorkspaceFleet(data);
  assert.equal(engineUnit(engines[0]), 1);
  assert.equal(engineUnit(engines[1]), undefined);
  assert.deepEqual(summarizeAlerts([...alerts, alerts[0]], {}), {
    total: 2, highPriority: 2, affectedEngines: 2, exceedances: 2,
    categories: { thermal: 1, vibration: 0, pressure: 1, performance: 0, unclassified: 0 },
  });
  assert.deepEqual(flightEvidence(alerts[0], 'egt').samples, [{ step: 120, value: 708, approximate: false }]);
  assert.equal(flightEvidence(alerts[1], 'vibration'), undefined);
});

test('archive queries retain recorded names, use documented symptoms, and exclude the originating case', () => {
  const data = trainingSnapshot();
  const recorded = { ...fixtureCase.team[0], displayName: 'Original recorded lead' };
  const history = { ...data.cases[0], id: 'ALT-012', currentInspection: 1, status: 'closed',
    completions: [{ number: 1, completedAt: '2026-12-05T15:00:00Z', assignedAt: '2026-12-04T12:00:00Z',
      finding: 'not_documented', verification: 'not_verified', recordedBy: recorded.staffId, leadId: recorded.staffId,
      recordedAt: '2026-12-05T15:00:00Z', rootCause: null, action: null, team: [recorded] }] };
  data.cases.push(history);
  const archive = workspaceArchive(data);
  const matches = findArchiveCases(archive, { ...emptyFilters, to: '2026-12-05' }, 'relevance', workspaceContext(data.cases[0]));
  assert.deepEqual(matches.map(item => item.record.id), ['ALT-012-inspection-1']);
  assert.equal(matches[0].record.participants[0].name, recorded.displayName);
  assert.equal(operationalExperience(data, recorded.staffId, toWorkspaceFleet(data).alerts), undefined);
  const { completed } = operationalExperience({ ...data, provenance: fixtureWorkspace.provenance }, recorded.staffId, toWorkspaceFleet(data).alerts);
  assert.equal(completed.length, 1);
});

test('assistant context resolves only authorized engine/case evidence and keeps simulation separate', () => {
  const training = trainingSnapshot();
  const context = workspaceDecisionContext(training, 'ENG-001', 'ALT-001');
  assert.equal(context.kind, 'synthetic-training');
  assert.match(context.evidence.find(item => item.id === 'case_observation_1').value, /708 °C.*680 °C.*28 °C above limit/);
  assert.deepEqual(context.observations[0], { id: 'case_observation_1', sensor: 'EGT', flight: 120, at: null, comparable: true, approximate: false });
  assert.equal(supportsReview(context, context.evidence.find(item => item.source === 'training-record')), true);
  assert.equal(supportsReview(context, { id: 'historical', source: 'training-record', label: 'Earlier reading', value: '≈640 °C' }), false);
  assert.ok(context.evidence.some(item => item.source === 'model-prediction'));
  assert.equal(workspaceDecisionContext(training, 'ENG-001', 'missing'), undefined);
  assert.equal(workspaceDecisionContext(training, 'missing', 'ALT-001'), undefined);
  const operational = workspaceDecisionContext(fixtureWorkspace, 'ENG-001');
  assert.ok(operational.evidence.some(item => supportsReview(operational, item)));
  assert.equal(supportsReview(operational, operational.evidence.find(item => item.source === 'model-prediction')), false);
  const simulation = workspaceDecisionContext({ ...fixtureWorkspace, simulation: true }, 'ENG-001');
  assert.equal(simulation.kind, 'synthetic-training');
  assert.match(simulation.description, /Fictional training engine|Synthetic training case/);
  assert.equal(readWorkspaceSnapshot({ ...training, cases: [{ ...fixtureCase, engineId: 'absent' }] }), undefined);
});

test('case review computes independent exceedances and the same score for different AI choices or no AI', () => {
  const training = trainingSnapshot();
  training.cases[0].observations = [
    ...training.cases[0].observations,
    { ...training.cases[0].observations[0], id: 'VIB-2', sensor: 'VIB', value: 4.8, limit: 4, unit: 'mm/s' },
  ];
  const context = workspaceDecisionContext(training, 'ENG-001', 'ALT-001');
  const review = prepareCaseReview(context, 'Compare EGT and vibration with their limits.');
  const first = review.parse({ focus: 'limits', evidenceIds: ['case_observation_1'], alternatives: ['timing'] });
  const second = review.parse({ focus: 'timing', evidenceIds: ['case_observation_1'], alternatives: ['independent'] });
  assert.ok(first && second);
  const example = exampleProposal(toWorkspaceFleet(training).alerts[0]);
  assert.match(example, /documented example limit.*same-flight vibration/);
  assert.equal(prepareCaseReview(context, example).response(first).compatibility.primary.score, 78.75);
  const unrelatedCase = { ...toWorkspaceFleet(training).alerts[0], record: undefined };
  assert.doesNotMatch(exampleProposal(unrelatedCase), /same-flight vibration/);
  assert.equal(review.parse({ focus: 'limits', evidenceIds: ['benchmark_rul'], alternatives: [] }), undefined);
  assert.equal(review.parse({ ...first, score: 100 }), undefined);
  const results = [review.response(first), review.response(second), review.response(undefined, 'provider_quota')];
  assert.equal(results[0].compatibility.primary.score, 82.5);
  assert.equal(prepareCaseReview(context, 'Compare EGT against its limit.').response(undefined).compatibility.primary.ratings.prerequisites.rating, 4);
  assert.deepEqual(results.slice(1).map(result => result.compatibility.primary), [results[0].compatibility.primary, results[0].compatibility.primary]);
  assert.ok(results.every(result => parseDecisionResponse(result)));
  assert.match(results[2].caseReview.findings[0], /EGT was 708 °C, 28 °C above the 680 °C example limit/);
  assert.match(results[2].caseReview.findings[1], /VIB was 4.8 mm\/s, 0.8 mm\/s above the 4 mm\/s example limit/);
  assert.match(results[2].caseReview.findings[2], /does not establish event order or a common cause/);
  assert.deepEqual(results[2].caseReview.ai, { status: 'unavailable', code: 'provider_quota' });
  assert.deepEqual(results[2].reviewOptions, []);
});

test('natural sensor inspection requests are recognized but need applicable inspection results', () => {
  const training = trainingSnapshot();
  const context = workspaceDecisionContext(training, 'ENG-001', 'ALT-001');
  const review = prepareCaseReview(context, 'Inspect the EGT sensor and wiring.');
  const selection = review.parse({ focus: 'independent', evidenceIds: ['case_observation_1'], alternatives: ['limits'] });
  assert.ok(selection);
  const result = review.response(selection);
  assert.equal(result.disposition, 'insufficient-evidence');
  assert.equal(result.compatibility.primary.ratings.actionSpecificity.rating, 4);
  assert.equal(result.compatibility.primary.score, null);
  assert.match(result.missingInformation.join(' '), /documented result for the proposed inspection/);
  assert.match(result.caseReview.findings[0], /708 °C/);
  const physicalRepair = prepareCaseReview(context, 'Inspect and replace the EGT sensor.');
  assert.equal(physicalRepair.response(undefined).compatibility.primary.ratings.actionSpecificity.rating, 2);
});

test('an Unsure finding and a missing pressure measurement keep their distinct evidence gaps', () => {
  const base = workspaceDecisionContext(trainingSnapshot(), 'ENG-001', 'ALT-001');
  const inspection = { id: 'case_inspection_1', label: 'Prior inspection outcome', value: 'Inspection 1 · unsure · not verified', source: 'training-record' };
  const context = { ...base, evidence: [...base.evidence, inspection], unsureInspectionIds: [inspection.id] };
  const unsure = prepareCaseReview(context, 'Assess whether the Unsure outcome supports a sensor artifact.');
  const picked = unsure.parse({ focus: 'independent', evidenceIds: [inspection.id], alternatives: ['baseline'] });
  assert.ok(picked);
  assert.match(unsure.response(picked).caseReview.findings.join(' '), /favors neither a physical event nor a measurement error/);
  assert.match(unsure.input.approaches.find(item => item.id === 'independent').relevance, /Independent agreement would corroborate the reading/);
  const pressure = prepareCaseReview(context, 'Compare the pressure index against its documented limit.');
  const missing = pressure.response(pressure.parse({ focus: 'pressure', evidenceIds: [], alternatives: ['baseline'] }));
  assert.equal(missing.compatibility.primary.score, null);
  assert.match(missing.caseReview.findings.join(' '), /No documented pressure measurement/);
  assert.match(missing.missingInformation.join(' '), /pressure measurement and its applicable comparison limit/);
});

test('supervisor activity counts attributable events on readable authorized cases', () => {
  const event = (id, kind, actorId = 'SUP-001', origin = 'authenticated_activity') => ({
    id, kind, actorId, actorName: null, subjectId: 'SUP-001', origin, at: '2026-12-05T15:00:00Z',
  });
  const authorized = { ...fixtureCase, activity: [
    event('1', 'ownership_assigned'), event('2', 'lead_transferred'), event('3', 'collaborator_removed'),
    event('4', 'case_closed'), event('5', 'case_closed'), event('6', 'case_reopened'), event('7', 'inspection_recorded'),
    event('8', 'collaborator_added', 'OTHER'), event('9', 'case_reopened', 'SUP-001', 'synthetic_history'),
  ] };
  const workspace = { ...fixtureWorkspace, cases: [
    authorized,
    { ...authorized, id: 'ALT-002', currentRead: false },
    { ...authorized, id: 'ALT-003', training: true },
    { ...fixtureCase, id: 'ALT-004', activity: [event('10', 'case_closed', 'OTHER')] },
  ] };
  const result = supervisoryActivity(workspace, 'SUP-001', toWorkspaceFleet(workspace).alerts);
  assert.deepEqual([result.supervised, result.assignments, result.reviewed, result.reopened], [1, 2, 1, 1]);
  assert.ok(result.activity.every(entry => entry.alertId === 'ALT-001' && Number(entry.id) <= 6));
  assert.equal(result.activity.length, 5);
  assert.equal(supervisoryActivity(trainingSnapshot(), 'SUP-001', []), undefined);
});

test('lifecycle test work refreshes fleet, archive, and profile without inflating experience or grounding a maintenance recommendation', () => {
  const record = { ...fixtureCase, id: 'LIFE-TEST-001', title: 'Synthetic lifecycle test · Thermal workflow' };
  const data = { ...fixtureWorkspace, cases: [record] };
  const staffId = record.team[0].staffId;
  const fleet = toWorkspaceFleet(data);
  assert.equal(summarizeAlerts(fleet.alerts, {}).total, 1);
  assert.equal(operationalExperience(data, staffId, fleet.alerts).active.length, 1);
  assert.equal(workspaceDecisionContext(data, record.engineId, record.id).kind, 'synthetic-training');
  const completed = { number: 1, completedAt: '2026-12-05T15:00:00Z', assignedAt: '2026-12-04T12:00:00Z', finding: 'unsure',
    verification: 'not_verified', recordedBy: staffId, leadId: staffId, recordedAt: '2026-12-05T15:00:00Z',
    rootCause: null, action: null, team: record.team };
  const closed = { ...data, cases: [{ ...record, status: 'closed', currentInspection: 1, completions: [completed] }] };
  const closedFleet = toWorkspaceFleet(closed);
  assert.equal(summarizeAlerts(closedFleet.alerts.filter(item => item.record.status !== 'closed'), {}).total, 0);
  assert.equal(workspaceArchive(closed)[0].source.kind, 'synthetic-lifecycle');
  const experience = operationalExperience(closed, staffId, closedFleet.alerts);
  assert.deepEqual(experience.active, []);
  assert.deepEqual(experience.completed, []);
});

test('combined simulation keeps V1 history out of professional experience', () => {
  const completed = { number: 1, completedAt: '2026-12-05T15:00:00Z', assignedAt: '2026-12-04T12:00:00Z',
    finding: 'unsure', verification: 'not_verified', recordedBy: 'TEST-001', leadId: 'TEST-001',
    recordedAt: '2026-12-05T15:00:00Z', rootCause: null, action: null, team: fixtureCase.team };
  const v1Case = { ...trainingSnapshot().cases[0], training: true, status: 'closed', currentInspection: 1,
    completions: [completed] };
  const lifecycle = { ...fixtureCase, id: 'LIFE-TEST-001', engineId: 'LIFE-TEST-ENGINE' };
  const mixed = { ...fixtureWorkspace, simulation: true,
    engines: [...fixtureWorkspace.engines, { id: 'LIFE-TEST-ENGINE', identity: 'fictional', benchmark: null }],
    cases: [v1Case, lifecycle] };
  const experience = operationalExperience(mixed, 'TEST-001', toWorkspaceFleet(mixed).alerts);
  assert.deepEqual(experience.completed, []);
  assert.deepEqual(experience.active.map(entry => entry.item.alert.id), ['LIFE-TEST-001']);
});

test('reviewed overlay links V1 evidence once and leaves closed high alerts in follow-up until verified', () => {
  const source = { ...trainingSnapshot().cases[0], observations: [
    ...trainingSnapshot().cases[0].observations,
    { ...fixtureCase.observations[0], id: 'E-2', value: 680, kind: 'observed_demo' },
    { ...fixtureCase.observations[0], id: 'E-3', value: 640, kind: 'approximate_history' },
  ] };
  const overlay = { ...fixtureCase, id: 'LIFE-TEST-ALT-001', sourceAlertId: source.id,
    observations: [], status: 'open', assignedAt: null, team: [] };
  const joined = mappedSimulationCase(overlay, source);
  assert.ok(joined);
  assert.equal(joined.observations.length, 3);
  assert.equal(mappedSimulationCase({ ...overlay, sourceAlertId: 'ALT-048' }, source), undefined);
  const data = { ...fixtureWorkspace, simulation: true, engines: trainingSnapshot().engines, cases: [joined] };
  assert.equal(toWorkspaceFleet(data).alerts.length, 1);
  const recorded = { ...joined, status: 'closed', currentInspection: 1, completions: [{ number: 1,
    completedAt: '2026-12-05T15:00:00Z', assignedAt: '2026-12-04T12:00:00Z',
    finding: 'further_inspection_required', verification: 'not_verified', recordedBy: 'TEST-001', leadId: 'TEST-001',
    recordedAt: '2026-12-05T15:00:00Z', rootCause: null, action: null, team: fixtureCase.team }] };
  assert.equal(unresolvedHighPriority(recorded), true);
  assert.equal(unresolvedHighPriority({ ...recorded, completions: [{ ...recorded.completions[0],
    finding: 'false_alarm', verification: 'verified' }] }), false);
  const archive = workspaceArchive({ ...data, cases: [recorded] });
  assert.deepEqual(archive.map(row => row.id), ['LIFE-TEST-ALT-001-inspection-1']);
  assert.equal(archive[0].observations.length, 3);
  const reopened = { ...recorded, status: 'open', currentInspection: null, completions: [
    { ...recorded.completions[0], finding: 'unsure', verification: 'not_verified' },
  ] };
  const review = workspaceDecisionContext({ ...data, cases: [reopened] }, reopened.engineId, reopened.id);
  assert.equal(review.evidence.find(item => item.id === 'case_inspection_1').value, 'Inspection 1 · unsure · not verified');
  assert.doesNotMatch(review.evidence.find(item => item.id === 'case_observation_3').value, /above|below/);
  const second = { ...recorded.completions[0], number: 2, completedAt: '2026-12-06T15:00:00Z' };
  const twice = { ...data, cases: [{ ...recorded, currentInspection: 2,
    completions: [...recorded.completions, second] }] };
  assert.equal(workspaceArchive(twice).length, 2);
  const experience = operationalExperience(twice, 'TEST-001', toWorkspaceFleet(twice).alerts);
  assert.equal(experience.simulation, true);
  assert.equal(experience.completed.length, 1, 'Repeated simulated closure counts once for experience');
});

test('closed investigation status is independent of verification and historical evidence comes only from documented observations', () => {
  const staffId = fixtureCase.team[0].staffId;
  const completion = { number: 1, completedAt: '2026-12-05T15:00:00Z', assignedAt: fixtureCase.assignedAt,
    finding: 'further_inspection_required', verification: 'not_verified', recordedBy: staffId, leadId: staffId,
    recordedAt: '2026-12-05T15:00:00Z', rootCause: null, action: null, team: fixtureCase.team };
  const accountCase = { ...fixtureCase, id: 'LIFE-TEST-001', title: 'Synthetic thermal workflow', status: 'closed',
    currentInspection: 1, completions: [completion], observations: [] };
  const data = { ...fixtureWorkspace, cases: [accountCase] };
  const [closed] = workspaceArchive(data);
  assert.equal(archiveStatusLabels[closed.status], 'Closed');
  assert.equal(closed.inspectionOutcome, 'Further inspection required');
  assert.equal(closed.verification, 'Not verified');
  assert.deepEqual(closed.observations, []);
  assert.deepEqual(closed.symptoms, ['egt']);
  assert.equal(describeMatch({ symptoms: closed.symptoms, sameEngine: false }, true), 'Shared alert signals · EGT');
  assert.equal(findArchiveCases([closed], { ...emptyFilters, query: 'exceedance' }, 'newest').length, 0);

  const measured = { ...fixtureCase.observations[0], id: 'later', sensor: 'VIB', unit: 'mm/s', value: 3.5, limit: 5 };
  const [current, historical] = workspaceArchive({ ...data, cases: [{
    ...accountCase, status: 'in_progress', currentInspection: null, observations: [measured],
  }] });
  assert.equal(archiveStatusLabels[current.status], 'In progress');
  assert.deepEqual(current.symptoms, ['egt', 'vibration']);
  assert.equal(current.observations[0].reading, 3.5);
  assert.equal(archiveStatusLabels[historical.status], 'Closed');
  assert.deepEqual(historical.participants, closed.participants);
  assert.deepEqual(historical.symptoms, ['egt']);
  assert.equal(historical.observations, undefined);
});
