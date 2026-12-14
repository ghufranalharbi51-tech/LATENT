import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cmapssSource, cmapssUnitCounts, normalizeCmapssSplit } from '../src/data/cmapss.ts';
import { cmapssSubsets } from '../src/data/contracts.ts';

const digest = buffer => createHash('sha256').update(buffer).digest('hex');
const usage = 'Usage: npm run data:import -- /path/to/CMAPSSData.zip EXPECTED_SHA256 [FD001 FD002 FD003 FD004]';

async function run([archiveName, expectedSha, ...requested]) {
  if (!archiveName || !/^[a-f0-9]{64}$/i.test(expectedSha ?? '')) throw new Error(usage);
  const subsets = requested.length ? [...new Set(requested)] : [...cmapssSubsets];
  if (subsets.some(subset => !cmapssSubsets.includes(subset))) throw new Error(usage);

  const archiveBytes = await readFile(resolve(archiveName));
  const archiveSha256 = digest(archiveBytes);
  if (archiveSha256 !== expectedSha.toLowerCase()) {
    throw new Error(`Archive SHA-256 mismatch. Expected ${expectedSha.toLowerCase()} and computed ${archiveSha256}.`);
  }

  const snapshot = await mkdtemp(join(tmpdir(), 'latent-cmapss-archive-'));
  try {
    const archive = join(snapshot, 'CMAPSSData.zip');
    await writeFile(archive, archiveBytes);
    await importVerifiedArchive(archive, archiveSha256, subsets);
  } finally {
    await rm(snapshot, { recursive: true, force: true });
  }
}

async function importVerifiedArchive(archive, archiveSha256, subsets) {
  const windows = process.platform === 'win32';
  const tool = windows ? 'tar.exe' : 'unzip';
  const entries = execFileSync(tool, [windows ? '-tf' : '-Z1', archive], { encoding: 'utf8' }).split(/\r?\n/);
  function extract(filename) {
    const matches = entries.filter(entry => entry.split('/').pop() === filename);
    if (matches.length !== 1 || !matches[0].split('/').every(part => /^[A-Za-z0-9_. -]+$/.test(part) && part !== '..')) {
      throw new Error(`Expected exactly one safe archive entry for ${filename}.`);
    }
    return execFileSync(tool, [windows ? '-xOf' : '-p', archive, matches[0]], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  }

  const output = new URL('../public/data/cmapss/', import.meta.url);
  await mkdir(output, { recursive: true });
  const directory = fileURLToPath(output);
  const staging = await mkdtemp(join(directory, '.staging-'));
  const normalizedName = `${archiveSha256}-${randomUUID()}`;
  const catalogFile = join(directory, `.${normalizedName}.json`);
  try {
    const catalog = { schemaVersion: 1, source: { ...cmapssSource, archiveSha256 }, generation: normalizedName, subsets: [] };
    for (const subset of subsets) {
      const description = { subset, splits: {} };
      for (const split of ['train', 'test']) {
        const data = normalizeCmapssSplit({
          subset, split, archiveSha256,
          observations: extract(`${split}_${subset}.txt`),
          ...(split === 'test' && { testRul: extract(`RUL_${subset}.txt`) }),
        });
        const unitCount = data.units.length;
        if (unitCount !== cmapssUnitCounts[subset][split]) {
          throw new Error(`${subset} ${split}: expected ${cmapssUnitCounts[subset][split]} units, found ${unitCount}.`);
        }
        const observationCount = data.units.reduce((total, unit) => total + unit.observations.length, 0);
        const contents = JSON.stringify(data);
        await writeFile(join(staging, `${subset}-${split}.json`), contents);
        description.splits[split] = { sha256: digest(contents), unitCount, observationCount };
        console.log(`${subset} ${split}: ${unitCount} units, ${observationCount} cycle observations.`);
      }
      catalog.subsets.push(description);
    }
    await writeFile(catalogFile, JSON.stringify(catalog, null, 2) + '\n');
    await rename(staging, join(directory, normalizedName));
    await rename(catalogFile, join(directory, 'index.json'));
    console.log(`Published local catalog for archive SHA-256 ${archiveSha256}.`);
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(catalogFile, { force: true });
  }
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
