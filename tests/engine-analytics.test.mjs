import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsCycleTicks, analyticsWindow, normalizeSensor, summarizeSensor } from '../src/data/engineAnalytics.ts';
import { rulSeries, trendSegments } from '../src/data/series.ts';
import { resolveEngineDetailsRoute } from '../src/detailRoutes.ts';

const samples = values => values.map((value, index) => ({ step: index + 1, value }));

test('classifies trends by ranked cycle order, including ties and constant channels', () => {
  assert.equal(summarizeSensor(samples([1, 2, 2, null, 3, 4, 5])).behavior, 'rising');
  assert.equal(summarizeSensor(samples([5, 4, 4, 3, 2, 1])).behavior, 'falling');
  assert.equal(summarizeSensor(samples([3, null, 3])).behavior, 'stable');
  assert.equal(summarizeSensor(samples([1, 4, 3, 4, 1, 2])).behavior, 'variable');
  assert.equal(summarizeSensor(samples([1, 2, 3, 4])).behavior, 'variable');
});

test('uses only observed readings for endpoints and preserves unavailable stats', () => {
  assert.deepEqual(summarizeSensor(samples([null, 8, 6, 10, null])), {
    min: 6, max: 10, change: 2, firstCycle: 2, lastCycle: 4, behavior: 'variable',
  });
  assert.equal(summarizeSensor(samples([null, 8, null])).change, undefined);
  assert.deepEqual(summarizeSensor(samples([null, null])), { behavior: 'unavailable' });
});

test('normalizes to a unitless window scale without changing the raw series or filling gaps', () => {
  const raw = samples([9, null, 5, 13, 13]);
  assert.deepEqual(normalizeSensor(raw), samples([0.5, null, 0, 1, 1]));
  assert.deepEqual(normalizeSensor(samples([4, null, 4])), samples([0, null, 0]));
  assert.deepEqual(raw, samples([9, null, 5, 13, 13]));
  assert.deepEqual(trendSegments(normalizeSensor(raw)).map(segment => segment.map(point => point.step)), [[1], [3, 4, 5]]);
});

test('retains observed cycle identity in cropped windows and chart axes', () => {
  const unit = { unitId: 2, observations: [1, 7, 9].map(cycle => ({ cycle, readings: [cycle] })) };
  assert.deepEqual(analyticsWindow(unit, 2).observations.map(item => item.cycle), [7, 9]);
  assert.equal(analyticsWindow(unit, 0), unit);
  assert.deepEqual(analyticsCycleTicks(1, 31), [1, 5, 10, 15, 20, 25, 31]);
  assert.deepEqual(analyticsCycleTicks(12, 12), [12]);
});

test('reference RUL remains available when prediction history is missing', () => {
  const unit = { unitId: 1, observations: [{ cycle: 2 }, { cycle: 4 }] };
  const truth = { unitId: 1, atCycle: 4, remainingCycles: 12 };
  const chart = rulSeries(unit, undefined, truth);
  assert.deepEqual(chart.samples, [{ step: 2, value: null }, { step: 4, value: null }]);
  assert.deepEqual(chart.reference, [{ step: 2, value: 14 }, { step: 4, value: 12 }]);
});

test('engine link parses sensor context without interpreting an alert as a simulator channel', () => {
  assert.equal(resolveEngineDetailsRoute('#engine-details/ENG-002?sensor=T30').engine?.id, 'ENG-002');
  assert.equal(resolveEngineDetailsRoute('#engine-details/ENG-002?sensor=T30').sensor, 'T30');
  assert.equal(resolveEngineDetailsRoute('#engine-details/ENG-002').sensor, undefined);
  assert.equal(resolveEngineDetailsRoute('#engine-details/unknown?sensor=T30').engine, undefined);
});
