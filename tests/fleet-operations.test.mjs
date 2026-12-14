import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { alerts, fleet } from '../src/fleet.ts';
import { alertTypes } from '../src/investigation-archive/records.ts';
import { trendSegments } from '../src/data/series.ts';
import {
  behaviorDistribution, behaviorWindow, documentedExceedances, estimateAt, fleetComparison, flightEvidence, flightEvidenceCase,
  investigationDistribution, primaryReading, priorityQueue, summarizeAlerts,
} from '../src/fleet-operations/metrics.ts';

import { finalPolishWorkspace } from './final-polish-fixture.mjs';
import { simulationPresentation, toWorkspaceFleet } from '../src/workspaceData.ts';

test('simulation presentation removes only the legacy engine and retains authorized case data for history', () => {
  const display = simulationPresentation(finalPolishWorkspace);
  assert.equal(display.engines.length, 6);
  assert.deepEqual(display.cases.map(item => item.id), ['LIFE-TEST-ALT-048', 'LIFE-TEST-ALT-001']);
  assert.equal(finalPolishWorkspace.cases.length, 3);
  assert.equal(simulationPresentation({ ...finalPolishWorkspace, simulation: undefined }).engines.length, 7);
});

test('the selected sensor uses one readable case from the selected engine', () => {
  const { alerts } = toWorkspaceFleet(simulationPresentation(finalPolishWorkspace));
  const [primary, thermal] = alerts;
  assert.equal(flightEvidenceCase(primary, alerts, primary.id, 'egt'), thermal);
  assert.equal(flightEvidenceCase(primary, [primary, { ...thermal, id: 'ENG-002' }], primary.id, 'egt'), primary);
  assert.equal(flightEvidenceCase(primary, [primary, { ...thermal, record: { ...thermal.record, currentRead: false } }], primary.id, 'egt'), primary);
  assert.equal(flightEvidenceCase(thermal, alerts, primary.id, 'egt'), thermal);
});

const [temperature, vibration] = alerts;
const unknown = { ...vibration, id: 'ENG-004', alert: { ...vibration.alert, id: 'ALT-004' } };

test('fleet indicators count unique active engine and sensor records with documented limits', () => {
  assert.deepEqual(summarizeAlerts([...alerts, temperature], alertTypes), {
    highPriority: 1, affectedEngines: 2, exceedances: 2,
    categories: { thermal: 1, vibration: 1, pressure: 0, performance: 0, unclassified: 0 }, total: 2,
  });
  assert.equal(summarizeAlerts([vibration], alertTypes).exceedances, undefined);
  assert.equal(summarizeAlerts([], alertTypes).exceedances, 0);
});

test('primary alert categories count each case once and report undocumented categories', () => {
  const peer = { ...temperature, alert: { ...temperature.alert, id: 'ALT-007' } };
  const summary = summarizeAlerts([...alerts, unknown, peer], alertTypes);
  assert.deepEqual(summary.categories, { thermal: 1, vibration: 1, pressure: 0, performance: 0, unclassified: 2 });
  assert.equal(summary.affectedEngines, 3);
  assert.equal(summary.total, 4);
});

test('priority orders severity first, then assignment, date and stable case identifier', () => {
  const peer = { ...temperature, alert: { ...temperature.alert, id: 'ALT-007', date: '01 Dec 2026' } };
  const recent = { ...temperature, alert: { ...temperature.alert, id: 'ALT-005', date: '02 Dec 2026' } };
  const tie = { ...recent, alert: { ...recent.alert, id: 'ALT-006' } };
  const rows = priorityQueue([temperature, peer, tie, vibration, recent], { 'ALT-001': { leadId: 'sarah', status: 1 } });
  assert.deepEqual(rows.map(({ item }) => item.alert.id), ['ALT-005', 'ALT-006', 'ALT-007', 'ALT-001', 'ALT-002']);
  assert.deepEqual(rows.map(({ assigned }) => assigned), [false, false, false, true, false]);
});

test('flight evidence retains the two documented EGT points and the single vibration point', () => {
  const egt = flightEvidence(temperature, 'egt');
  assert.equal(egt.limit, 680);
  assert.deepEqual(egt.samples, [{ step: 115, value: 640, approximate: true }, { step: 120, value: 708 }]);
  assert.deepEqual(trendSegments(egt.samples).map(segment => segment.length), [1, 1]);
  assert.deepEqual(flightEvidence(temperature, 'vibration').samples, [{ step: 120, value: 4.8 }]);
  assert.equal(flightEvidence(vibration, 'vibration'), undefined);
  assert.equal(flightEvidence(undefined, 'egt'), undefined);
});

test('anomaly and priority readings use documented measurements with explicit limits and evidence quality', () => {
  const item = { ...temperature, record: { category: 'pressure', observations: [
    { id: 'approximation', flight: 117, sensor: 'PRESSURE_INDEX', unit: 'demo units', value: 105, limit: 100, kind: 'approximate_history' },
    { id: 'without-limit', flight: 119, sensor: 'VIB', unit: 'mm/s', value: 7, limit: null },
    { id: 'observed', flight: 120, sensor: 'PRESSURE_INDEX', unit: 'demo units', value: 106, limit: 100 },
    { id: 'below-limit', flight: 120, sensor: 'EGT', unit: '°C', value: 620, limit: 680 },
  ] } };
  assert.deepEqual(documentedExceedances([item, item]), {
    counts: { EGT: 0, Pressure: 1, Vibration: 0, Performance: 0, Other: 0 },
    measured: { EGT: 1, Pressure: 1, Vibration: 0, Performance: 0, Other: 0 },
    total: 1,
    measurements: 2,
  });
  assert.equal(primaryReading(item)?.latest, 106);
  assert.equal(primaryReading(item)?.limit, 100);
  assert.equal(primaryReading({ ...item, record: { ...item.record, observations: [] } }), undefined);
});

test('investigation status counts visible cases once and treats administrative closure as closed', () => {
  const closed = { ...temperature, record: { status: 'closed', currentRead: true, team: [] } };
  const hidden = { ...unknown, record: { status: 'in_progress', currentRead: false, team: [] } };
  const assigned = { ...vibration, record: { status: 'open', currentRead: true, team: [{ role: 'lead' }] } };
  assert.deepEqual(investigationDistribution([closed, closed, assigned, hidden], {}), {
    total: 2,
    counts: { 'In progress': 0, 'Open · assigned': 1, 'Pending assignment': 0, Closed: 1 },
  });
});

function sampleUnit(unitId, cycles, values, firstCycle = 10) {
  return {
    unit: { unitId, observations: cycles.map(cycle => ({ cycle, readings: [] })) },
    predictions: values && { input: { unitId }, firstCycle, values },
  };
}

test('fleet RUL uses the highest common recorded cycle and leaves missing predictions unavailable', () => {
  const ids = [...fleet.map(item => item.id), 'ENG-004'];
  const benchmark = {
    [ids[0]]: sampleUnit(1, [10, 11, 12], [30, 31, 32]),
    [ids[1]]: sampleUnit(2, [10, 11, 13], [42, 21, 19, 18]),
    [ids[2]]: sampleUnit(3, [10, 11], undefined),
    [ids[3]]: sampleUnit(4, [10, 11], [20, 11]),
  };
  const comparison = fleetComparison(ids, benchmark, ids.slice(0, 3));
  assert.equal(comparison.cycle, 11);
  assert.deepEqual(comparison.rows.map(row => row.value), [31, 21, undefined, undefined]);
  assert.deepEqual(comparison.lowest, { id: 'ENG-002', value: 21 });
  assert.equal(estimateAt(benchmark[ids[1]], 12), undefined);
  assert.equal(estimateAt({ ...benchmark[ids[0]], predictions: benchmark[ids[1]].predictions }, 11), undefined);
  assert.equal(fleetComparison(ids, benchmark, [...ids, 'ENG-005']).cycle, undefined);
});

test('behavior uses the most recent twenty observed cycles and the shared classifier', () => {
  const observations = Array.from({ length: 25 }, (_, index) => {
    const cycle = index + 1;
    return { cycle, readings: [cycle, 26 - cycle, 3, cycle % 2, null] };
  });
  observations[0].readings[2] = 21;
  assert.deepEqual(behaviorDistribution({ unitId: 2, observations }, 5), {
    counts: { rising: 1, falling: 1, stable: 1, variable: 1, unavailable: 1 }, sampleCount: behaviorWindow, first: 6, last: 25,
  });
});

test('integration comparison retains pinned model values on the benchmark cycle', () => {
  const values = JSON.parse(readFileSync(new URL('../public/data/rul/FD001-test.json', import.meta.url)));
  const ids = fleet.map(item => item.id);
  const benchmark = Object.fromEntries(ids.map((id, index) => {
    const unitId = index + 1;
    const history = values.units[unitId];
    const cycles = Array.from({ length: values.firstCycle + history.length - 1 }, (_, step) => step + 1);
    return [id, sampleUnit(unitId, cycles, history, values.firstCycle)];
  }));
  const comparison = fleetComparison(ids, benchmark, ids);
  assert.equal(comparison.cycle, 31);
  assert.deepEqual(comparison.rows.map(row => row.value.toFixed(1)), ['120.5', '125.0', '78.5']);
  assert.equal(comparison.lowest.id, 'ENG-003');
});
