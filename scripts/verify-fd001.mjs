import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { datasetSplits } from '../src/data/contracts.ts';
import { validCatalog } from '../src/data/datasetReader.ts';
import manifest from '../shared/fd001-prediction-manifest.json' with { type: 'json' };

// Digests of the normalized sensor splits verified in the Stage 2 and 3 builds.
const sensors = {
  train: { sha256: '22975f8284b86aaad98d85f0069462d192b3214192cc1fded103d1de72b212b3', observationCount: 20631 },
  test: { sha256: '1a58a5160e902472f0dc97bc4bf43c1d69a85d844714578e6598e87f0b4f9420', observationCount: 13096 },
};

async function verifyFile(path, expected) {
  const bytes = await readFile(path);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new Error(`FD001 SHA-256 mismatch: ${path}`);
  }
}

export async function verifyPredictions(root) {
  for (const split of datasetSplits) {
    await verifyFile(join(root, 'data', 'rul', `FD001-${split}.json`), manifest.splits[split]);
  }
}

export async function verifySensors(root, { allowUnprepared = false } = {}) {
  const directory = join(root, 'data', 'cmapss');
  const index = join(directory, 'index.json');
  const text = await readFile(index, 'utf8').catch(error => {
    if (allowUnprepared && error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (text === undefined) return false;

  const catalog = JSON.parse(text);
  if (!validCatalog(catalog) || catalog.source.archiveSha256 !== manifest.archiveSha256
    || catalog.subsets.length !== 1 || catalog.subsets[0].subset !== 'FD001') {
    throw new Error(`Invalid pinned FD001 catalog: ${index}`);
  }
  for (const split of datasetSplits) {
    const artifact = catalog.subsets[0].splits[split];
    const pin = sensors[split];
    if (artifact.sha256 !== pin.sha256 || artifact.observationCount !== pin.observationCount) {
      throw new Error(`FD001 ${split} catalog metadata does not match the approved sensor split.`);
    }
    await verifyFile(join(directory, catalog.generation, `FD001-${split}.json`), pin.sha256);
  }
  return true;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const root = process.argv[2] ?? 'dist';
    await verifyPredictions(root);
    await verifySensors(root);
    console.log(`Verified the approved FD001 catalog, sensor splits and predictions in ${root}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
