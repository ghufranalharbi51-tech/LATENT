import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cmapssSource } from '../src/data/cmapss.ts';
import manifest from '../shared/fd001-prediction-manifest.json' with { type: 'json' };
import { verifyPredictions, verifySensors } from '../scripts/verify-fd001.mjs';

const predictionPaths = ['public/data/rul/FD001-train.json', 'public/data/rul/FD001-test.json'];

async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'latent-fd001-build-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('Git autocrlf checkout keeps the original prediction bytes', async t => {
  const root = await scratch(t);
  await mkdir(join(root, 'public', 'data', 'rul'), { recursive: true });
  for (const file of ['.gitattributes', ...predictionPaths]) {
    await copyFile(new URL(`../${file}`, import.meta.url), join(root, file));
  }
  await writeFile(join(root, 'ordinary.txt'), 'text file\n');
  function git(...args) {
    return execFileSync('git', ['-c', 'core.autocrlf=true', '-c', 'core.eol=crlf', ...args],
      { cwd: root, stdio: 'pipe' });
  }
  git('init', '-q');
  git('add', '.gitattributes', 'ordinary.txt', ...predictionPaths);
  await Promise.all([...predictionPaths, 'ordinary.txt'].map(file => rm(join(root, file))));
  git('checkout-index', '--all', '--force');

  assert.equal(await readFile(join(root, 'ordinary.txt'), 'utf8'), 'text file\r\n');
  await verifyPredictions(join(root, 'public'));
  for (const file of predictionPaths) {
    assert.deepEqual(await readFile(join(root, file)), await readFile(new URL(`../${file}`, import.meta.url)));
  }
});

test('prediction verification rejects CRLF drift and missing packaged files', async t => {
  const root = await scratch(t);
  await mkdir(join(root, 'public', 'data', 'rul'), { recursive: true });
  for (const file of predictionPaths) {
    await copyFile(new URL(`../${file}`, import.meta.url), join(root, file));
  }
  const publicRoot = join(root, 'public');
  await verifyPredictions(publicRoot);
  const file = join(root, predictionPaths[0]);
  const contents = await readFile(file, 'utf8');
  await writeFile(file, contents.replace(/\n/g, '\r\n'));
  await assert.rejects(verifyPredictions(publicRoot), /FD001 SHA-256 mismatch/);
  await rm(file);
  await assert.rejects(verifyPredictions(publicRoot), { code: 'ENOENT' });
});

test('only a missing source catalog permits preparation; packaged and cache checks fail closed', async t => {
  const root = await scratch(t);
  assert.equal(await verifySensors(root, { allowUnprepared: true }), false);
  await assert.rejects(verifySensors(root), { code: 'ENOENT' });
  const directory = join(root, 'data', 'cmapss');
  await mkdir(directory, { recursive: true });
  const index = join(directory, 'index.json');
  await writeFile(index, '{}');
  await assert.rejects(verifySensors(root, { allowUnprepared: true }), /Invalid pinned FD001 catalog/);

  const catalog = {
    schemaVersion: 1,
    source: { ...cmapssSource, archiveSha256: manifest.archiveSha256 },
    generation: manifest.archiveSha256 + '-00000000-0000-0000-0000-000000000000',
    subsets: [{
      subset: 'FD001',
      splits: {
        train: { sha256: '0'.repeat(64), unitCount: 100, observationCount: 20631 },
        test: { sha256: '1a58a5160e902472f0dc97bc4bf43c1d69a85d844714578e6598e87f0b4f9420', unitCount: 100, observationCount: 13096 },
      },
    }],
  };
  await writeFile(index, JSON.stringify(catalog));
  await assert.rejects(verifySensors(root), /catalog metadata does not match the approved sensor split/);

  catalog.subsets[0].splits.train.sha256 = '22975f8284b86aaad98d85f0069462d192b3214192cc1fded103d1de72b212b3';
  await writeFile(index, JSON.stringify(catalog));
  await assert.rejects(verifySensors(root, { allowUnprepared: true }), { code: 'ENOENT' });
  const generation = join(directory, catalog.generation);
  await mkdir(generation);
  await writeFile(join(generation, 'FD001-train.json'), '{}');
  await assert.rejects(verifySensors(root), /FD001 SHA-256 mismatch/);
});
