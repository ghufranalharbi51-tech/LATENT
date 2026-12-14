import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import samples from '../shared/fd001-samples.json' with { type: 'json' };
import report from '../ml/evaluation.json' with { type: 'json' };
import { createPredictionReader, readRulArtifact, rulArchiveSha256 } from '../src/data/predictions.ts';
import { rulSeries, trendSegments } from '../src/data/series.ts';

const file = split => readFile(new URL(`../public/data/rul/FD001-${split}.json`, import.meta.url));
const input = { datasetId: 'nasa-cmapss', archiveSha256: rulArchiveSha256, subset: 'FD001', split: 'test',
  unitId: 1, cycle: 31 };

test('the generated asset joins the correct split, unit and cycle and matches the assistant sample', async () => {
  const requests = [];
  const reader = createPredictionReader(async url => {
    requests.push(url);
    return new Response(await file(url.includes('-test') ? 'test' : 'train'));
  });
  for (const sample of samples) {
    const prediction = await reader.readPredictions(sample.input);
    assert.equal(prediction.status, 'available');
    assert.deepEqual(prediction.data[0].input, sample.input);
    assert.equal(prediction.data[0].value, sample.rul);
    assert.equal(prediction.data[0].model.version, report.weightsSha256);
    assert.equal(prediction.data[0].uncertainty, undefined);
  }
  const otherSplit = await reader.readPredictions({ ...input, split: 'train' });
  assert.equal(otherSplit.status, 'available');
  assert.notEqual(otherSplit.data[0].value, samples[0].rul);
  assert.deepEqual(requests, ['./data/rul/FD001-test.json', './data/rul/FD001-train.json']);
});

test('archive mismatches, incorrect subsets, invalid units and short windows yield no prediction', async () => {
  const reader = createPredictionReader(async () => { assert.fail('must not load incompatible data'); });
  for (const patch of [{ archiveSha256: '0'.repeat(64) }, { subset: 'FD002' }, { unitId: 101 }, { cycle: 9 }]) {
    assert.equal((await reader.readPredictions({ ...input, ...patch })).status, 'unavailable');
  }
  const loaded = createPredictionReader(async () => new Response(await file('test')));
  assert.equal((await loaded.readPredictions({ ...input, cycle: 32 })).status, 'unavailable');
});

test('per-cycle RUL displays exact stored values, preserves absent windows and keeps reference labels separate', async () => {
  const testBytes = await file('test');
  const reader = createPredictionReader(async () => new Response(testBytes));
  const history = await reader.readRulHistory(input);
  assert.equal(history.status, 'available');
  assert.equal(history.data.firstCycle, 10);
  assert.equal(history.data.values.length, 22);
  const unit = { unitId: 1, observations: Array.from({ length: 32 }, (_, i) => ({ cycle: i + 1, readings: [] })) };
  const truth = { unitId: 1, atCycle: 31, remainingCycles: 112, basis: 'nasa-test-end-rul' };
  const { samples: estimates, reference } = rulSeries(unit, history.data, truth);
  assert.deepEqual(estimates.slice(0, 9).map(({ value }) => value), Array(9).fill(null));
  assert.deepEqual(trendSegments(estimates).flat(), JSON.parse(testBytes).units[1].map((value, index) => ({ step: index + 10, value })));
  assert.deepEqual(estimates[30], { step: 31, value: samples[0].rul });
  assert.deepEqual(estimates[31], { step: 32, value: null });
  assert.deepEqual(reference[0], { step: 1, value: 142 });
  assert.deepEqual(reference[30], { step: 31, value: 112 });
  assert.deepEqual(reference[31], { step: 32, value: null });
  assert.ok(rulSeries({ ...unit, unitId: 2 }, history.data, truth).samples.every(({ value }) => value === null));
  assert.deepEqual(rulSeries({ ...unit, unitId: 2 }, history.data, truth).reference, []);
});

test('corrupt or mismatched inference assets fail closed and can be retried', async () => {
  let count = 0;
  const reader = createPredictionReader(async () => new Response(++count === 1 ? 'corrupt' : await file('test')));
  assert.equal((await reader.readPredictions(input)).status, 'error');
  assert.equal((await reader.readPredictions(input)).status, 'available');
  assert.equal(readRulArtifact(JSON.parse(await file('train')), 'test'), undefined);
});

test('notebook partitions are disjoint and evaluation identity and counts are reproducible', () => {
  const { train, validation, heldOut } = report.notebookSplit;
  assert.deepEqual([train.length, validation.length, heldOut.length], [64, 16, 20]);
  assert.equal(new Set([...train, ...validation, ...heldOut]).size, 100);
  assert.equal(report.healthyTrainingRows, 4004);
  assert.equal(report.window, 10);
  assert.deepEqual([report.notebookValidation.count, report.notebookHeldOut.count, report.nasaTestTerminalCapped.count],
    [2966, 3890, 100]);
  assert.equal(report.workbookComparison.exactNumericMatch, true);
});
