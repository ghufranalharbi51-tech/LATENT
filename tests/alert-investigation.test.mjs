import assert from 'node:assert/strict';
import test from 'node:test';
import { applyInvestigationCommand, canManageInvestigation, unassignedInvestigation } from '../src/alert-investigation/model.ts';
import { escalationReadout, previewEngineers } from '../src/alert-investigation/fixtures.ts';
import { engineDetailsLink, resolveHistoryRoute, similarCasesLink } from '../src/detailRoutes.ts';
import { alertSensorEvidence, thresholdDifference } from '../src/sensorEvidence.ts';
import { trendSegments } from '../src/data/series.ts';
import { fleet } from '../src/fleet.ts';

const [sarah, ahmad, maya, viewer] = previewEngineers;
const at = '2026-12-04T10:00:00.000Z';
const update = (record, actor, command) => applyInvestigationCommand(record, actor, previewEngineers, command, at);
const start = () => update(unassignedInvestigation, sarah, { kind: 'status', target: 1 }).record;

test('trigger readings and exceedances are tied to their illustrative alert', () => {
  const evidence = alertSensorEvidence('ALT-001');
  assert.deepEqual(evidence.readings.map(({ name, limit, observed, unit, precision }) => [name, limit, observed, unit, thresholdDifference(observed, limit, precision)]), [
    ['Exhaust gas temperature', 680, 708, '°C', 28], ['Engine vibration', 4, 4.8, 'mm/s', 0.8],
  ]);
  assert.equal(thresholdDifference(3.2, 4, 1), -0.8);
  assert.equal(alertSensorEvidence('ALT-002'), undefined);
  assert.equal(alertSensorEvidence('unknown'), undefined);
});

test('the EGT history uses two observations, preserves the approximation and leaves flights 116–119 missing', () => {
  const { history } = alertSensorEvidence('ALT-001');
  assert.deepEqual(history.observations, [{ step: 115, value: 640, approximate: true }, { step: 120, value: 708 }]);
  assert.deepEqual(trendSegments(history.observations).map(points => points.map(point => point.step)), [[115], [120]]);
  assert.equal(history.threshold, 680);
  assert.match(history.gap, /116–119/);
});

test('starting the review requires an eligible role and assigns exactly one lead', () => {
  assert.equal(canManageInvestigation(unassignedInvestigation, viewer), false);
  assert.match(update(unassignedInvestigation, { ...viewer, eligible: true }, { kind: 'status', target: 1 }).error, /cannot change/);
  assert.match(update(unassignedInvestigation, sarah, { kind: 'status', target: 2, outcome: 'Unsure' }).error, /unavailable/);
  const record = start();
  assert.deepEqual([record.status, record.leadId, record.collaboratorIds], [1, sarah.id, []]);
  assert.match(update(record, ahmad, { kind: 'status', target: 1 }).error, /cannot change/);
  assert.match(update(record, sarah, { kind: 'status', target: 1 }).error, /unavailable/);
  assert.equal(unassignedInvestigation.leadId, undefined);
});

test('the lead manages eligible collaborators and can transfer sole ownership', () => {
  const record = start();
  assert.match(update(record, viewer, { kind: 'add', engineerId: ahmad.id }).error, /cannot change/);
  assert.match(update(record, sarah, { kind: 'add', engineerId: viewer.id }).error, /eligible engineer/);
  assert.match(update(record, sarah, { kind: 'add', engineerId: sarah.id }).error, /current lead/);
  const withMember = update(record, sarah, { kind: 'add', engineerId: ahmad.id }).record;
  assert.deepEqual(withMember.collaboratorIds, [ahmad.id]);
  assert.match(update(withMember, sarah, { kind: 'add', engineerId: ahmad.id }).error, /already changed/);
  const reassigned = update(withMember, sarah, { kind: 'reassign', engineerId: ahmad.id }).record;
  assert.equal(reassigned.leadId, ahmad.id);
  assert.deepEqual(reassigned.collaboratorIds, [sarah.id]);
  assert.equal(canManageInvestigation(reassigned, sarah), false);
  const removed = update(reassigned, ahmad, { kind: 'remove', engineerId: sarah.id }).record;
  assert.deepEqual(removed.collaboratorIds, []);
});

test('resolution requires a valid outcome and preserves a closed team snapshot through reopening and reset', () => {
  const active = update(start(), sarah, { kind: 'add', engineerId: maya.id }).record;
  assert.match(update(active, sarah, { kind: 'status', target: 2 }).error, /inspection outcome/);
  assert.match(update(active, sarah, { kind: 'outcome', outcome: 'Unknown' }).error, /valid inspection outcome/);
  const inspected = update(active, sarah, { kind: 'outcome', outcome: 'Unsure' }).record;
  const resolved = update(inspected, sarah, { kind: 'status', target: 2 }).record;
  assert.deepEqual([resolved.status, resolved.leadId, resolved.collaboratorIds, resolved.outcome], [2, sarah.id, [maya.id], 'Unsure']);
  assert.match(update(resolved, sarah, { kind: 'remove', engineerId: maya.id }).error, /Start or reopen/);
  assert.match(update(resolved, sarah, { kind: 'outcome', outcome: 'False alarm' }).error, /Start or reopen/);
  const reopened = update(resolved, sarah, { kind: 'status', target: 1 }).record;
  assert.equal(reopened.leadId, sarah.id);
  const reset = update(reopened, sarah, { kind: 'status', target: 0 }).record;
  assert.equal(reset.leadId, undefined);
  assert.deepEqual(reset.events.find(event => event.state.status === 2).state, {
    status: 2, leadId: sarah.id, collaboratorIds: [maya.id], outcome: 'Unsure',
  });
});

test('the review fixtures cover remaining, overdue and unavailable deadlines', () => {
  assert.equal(escalationReadout('remaining'), '04:32');
  assert.equal(escalationReadout('overdue'), 'Overdue');
  assert.equal(escalationReadout('unavailable'), 'Unavailable');
});

test('similar cases preserves current alert and engine without mapping a training reading to an FD001 sensor', () => {
  assert.equal(engineDetailsLink(fleet[0]), '#engine-details/ENG-001');
  assert.deepEqual(resolveHistoryRoute(similarCasesLink(fleet[0])), { alert: fleet[0], similar: true });
  assert.deepEqual(resolveHistoryRoute('#alert-history/ALT-002'), { alert: fleet[1], similar: false });
});
