import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { cmapssChannels, cmapssSource, cmapssUnitCounts, normalizeCmapssSplit } from '../src/data/cmapss.ts';
import { validCatalog, validSplit } from '../src/data/datasetReader.ts';
import { compareSensorCycles, remainingAtCycle, sensorSeries, trendSegments } from '../src/data/series.ts';

const archiveSha256 = 'ba'.repeat(32);
const generation = `${archiveSha256}-00000000-0000-4000-8000-000000000001`;
const row = (id, cycle, first = 1) => [id, cycle, -0.001, 0.84, 100, ...Array.from({ length: 21 }, (_, index) => first + index)].join('\t');
const base = { subset: 'FD002', archiveSha256 };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('normalizes whitespace, exact channel order, raw operating settings and observed cycles', () => {
  const data = normalizeCmapssSplit({
    ...base, split: 'train', observations: `  ${row(1, 1, 518.67)}  \r\n${row(1, 3, 519.34)}\r\n \r\n${row(2, 1)}\r\n`,
  });
  assert.equal(cmapssChannels.length, 21);
  assert.deepEqual(data.units.map(unit => unit.unitId), [1, 2]);
  assert.deepEqual(data.units[0].observations[0].condition.settings, [-0.001, 0.84, 100]);
  assert.deepEqual(sensorSeries(data.units[0], 0), {
    samples: [{ step: 1, value: 518.67 }, { step: 3, value: 519.34 }],
    stepTicks: [1, 2, 3], valueTicks: [519.34, 518.67],
  });
});

test('keeps train and test identity separate and imports only terminal benchmark truth', () => {
  const observations = [row(1, 1), row(1, 2), row(2, 1)].join('\n');
  const train = normalizeCmapssSplit({ ...base, split: 'train', observations });
  const testing = normalizeCmapssSplit({ ...base, split: 'test', observations, testRul: '112\n 98\n' });
  assert.notEqual(train.split, testing.split);
  assert.equal(train.units[0].unitId, testing.units[0].unitId);
  assert.deepEqual(train.groundTruth[0], { unitId: 1, atCycle: 2, remainingCycles: 0, basis: 'train-run-to-failure' });
  assert.deepEqual(testing.groundTruth[1], { unitId: 2, atCycle: 1, remainingCycles: 98, basis: 'nasa-test-end-rul' });
  assert.equal(remainingAtCycle(testing.groundTruth[0], 1), 113);
  assert.equal(remainingAtCycle(testing.groundTruth[0], 2), 112);
  assert.equal(remainingAtCycle(testing.groundTruth[0], 3), undefined);
  assert.ok(!('remainingCycles' in testing.units[0].observations[0]));
});

test('sensor comparisons stay within the selected unit, channel and observed earlier cycles', () => {
  const { units: [unit] } = normalizeCmapssSplit({ ...base, split: 'train',
    observations: [row(1, 1, 12.75), row(1, 3, 15.5), row(2, 1, 99), row(2, 2, 90)].join('\n') });
  assert.deepEqual(compareSensorCycles(unit, 2, 1, 3), { baseline: 14.75, selected: 17.5, change: 2.75 });
  assert.equal(compareSensorCycles(unit, 2, 2, 3), undefined);
  assert.equal(compareSensorCycles(unit, 2, 3, 3), undefined);
  assert.equal(compareSensorCycles(unit, 2, 3, 1), undefined);
  assert.equal(compareSensorCycles(unit, 21, 1, 3), undefined);
});

test('chart series do not connect or interpolate across missing observations', () => {
  const samples = [
    { step: 6, value: 31.4 }, { step: 2, value: null }, { step: 1, value: 32.5 },
    { step: 3, value: 32.2 }, { step: 4, value: 32 },
  ];
  const segments = trendSegments(samples);
  assert.deepEqual(segments.map(part => part.map(({ step }) => step)), [[1], [3, 4], [6]]);
  assert.deepEqual(segments.flat().map(({ value }) => value), [32.5, 32.2, 32, 31.4]);
  assert.equal(samples[0].step, 6);
});

test('rejects malformed rows, duplicate cycles, skipped unit IDs, and mismatched or invalid labels', () => {
  const train = observations => normalizeCmapssSplit({ ...base, split: 'train', observations });
  assert.throws(() => train(''), /no observations/);
  assert.throws(() => train('1 1 0'), /26 finite/);
  assert.throws(() => train(row(1, 1, Infinity)), /26 finite/);
  assert.throws(() => train(row(1.5, 1)), /positive integers/);
  assert.throws(() => train([row(1, 1), row(1, 1)].join('\n')), /cycles must increase/);
  assert.throws(() => train([row(1, 1), row(3, 1)].join('\n')), /next unit/);
  assert.throws(() => train(row(1, 2)), /cycle 1/);
  assert.throws(() => normalizeCmapssSplit({ ...base, split: 'train', observations: row(1, 1), testRul: '5' }), /training inputs/);
  for (const labels of ['', '10\n20', '-1', '1.5']) {
    assert.throws(() => normalizeCmapssSplit({ ...base, split: 'test', observations: row(1, 1), testRul: labels }), /one nonnegative integer/);
  }
});

test('all supported subset catalogs enforce canonical counts and safe archive/generation provenance', () => {
  const subsets = Object.entries(cmapssUnitCounts).map(([subset, splits]) => ({
    subset,
    splits: Object.fromEntries(Object.entries(splits).map(([key, unitCount]) => [key, { sha256: archiveSha256, unitCount, observationCount: unitCount * 10 }])),
  }));
  const catalog = { schemaVersion: 1, source: { ...cmapssSource, archiveSha256 }, generation, subsets };
  assert.equal(validCatalog(catalog), true);
  assert.equal(validCatalog({ ...catalog, generation: '../unsafe' }), false);
  assert.equal(validCatalog({ ...catalog, subsets: [subsets[0], subsets[0]] }), false);
  assert.equal(validCatalog({ ...catalog, subsets: [{ ...subsets[0], splits: { ...subsets[0].splits, train: { ...subsets[0].splits.train, unitCount: 1 } } }] }), false);
  assert.equal(validCatalog({ ...catalog, source: { ...catalog.source, publisher: 'Example' } }), false);
});

test('normalized validation binds payloads to the catalog identity and rejects forged label context', () => {
  const data = normalizeCmapssSplit({ ...base, split: 'test', observations: row(1, 1), testRul: '4' });
  const catalog = { source: { ...cmapssSource, archiveSha256 } };
  const artifact = { sha256: digest(data), unitCount: 1, observationCount: 1 };
  assert.ok(validSplit(data, catalog, 'FD002', 'test', artifact));
  assert.equal(validSplit(data, catalog, 'FD002', 'train', artifact), false);
  assert.equal(validSplit({ ...data, subset: 'FD004' }, catalog, 'FD002', 'test', artifact), false);
  assert.equal(validSplit({ ...data, groundTruth: [{ ...data.groundTruth[0], basis: 'train-run-to-failure' }] }, catalog, 'FD002', 'test', artifact), false);
  assert.equal(validSplit({ ...data, groundTruth: [{ ...data.groundTruth[0], atCycle: 2 }] }, catalog, 'FD002', 'test', artifact), false);
});

test('reader distinguishes absent, malformed and corrupted local assets and verifies intact bytes', async t => {
  const { cmapssReader } = await import('../src/data/datasetReader.ts');
  const observations = Array.from({ length: 100 }, (_, index) => row(index + 1, 1)).join('\n');
  const data = normalizeCmapssSplit({ ...base, subset: 'FD001', split: 'train', observations });
  const artifact = { sha256: digest(data), unitCount: 100, observationCount: 100 };
  const catalog = {
    schemaVersion: 1, source: { ...cmapssSource, archiveSha256 }, generation,
    subsets: [{ subset: 'FD001', splits: { train: artifact, test: artifact } }],
  };
  let respond = () => new Response('Not found', { status: 404 });
  globalThis.window = { location: { protocol: 'http:' } };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(respond()));
  assert.equal((await cmapssReader.readCatalog()).status, 'unavailable');
  respond = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
  assert.equal((await cmapssReader.readCatalog()).status, 'unavailable');
  respond = () => Response.json({ schemaVersion: 900 });
  assert.equal((await cmapssReader.readCatalog()).status, 'error');
  respond = () => Response.json(catalog);
  assert.equal((await cmapssReader.readCatalog()).status, 'available');
  respond = () => Response.json({ ...data, split: 'test' });
  assert.match((await cmapssReader.readSplit(catalog, 'FD001', 'train')).reason, /integrity check/);
  respond = () => Response.json(data);
  assert.equal((await cmapssReader.readSplit(catalog, 'FD001', 'train')).status, 'available');
});
