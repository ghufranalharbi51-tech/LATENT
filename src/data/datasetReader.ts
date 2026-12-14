import { cmapssChannels, cmapssSource, cmapssUnitCounts } from './cmapss.ts';
import { cmapssSubsets, datasetSplits, type Availability, type CmapssSubset, type DatasetCatalog, type DatasetReader, type DatasetSplit, type SensorSplitData, type SplitArtifact } from './contracts.ts';

const sha256Pattern = /^[a-f0-9]{64}$/;
const generationPattern = /^[a-f0-9]{64}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const dataDirectory = './data/cmapss';
const noCatalog: Availability<never> = { status: 'unavailable', reason: 'No verified C-MAPSS dataset has been imported into this build.' };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const digestString = (value: unknown): value is string => typeof value === 'string' && sha256Pattern.test(value);

function validArtifact(value: unknown, subset: CmapssSubset, split: DatasetSplit): value is SplitArtifact {
  return object(value) && digestString(value.sha256) && value.unitCount === cmapssUnitCounts[subset][split]
    && positive(value.observationCount) && value.observationCount >= value.unitCount;
}

export function validCatalog(value: unknown): value is DatasetCatalog {
  if (!object(value) || value.schemaVersion !== 1 || !object(value.source)) return false;
  const source = value.source;
  if (!digestString(source.archiveSha256) || typeof value.generation !== 'string'
    || !generationPattern.test(value.generation) || !value.generation.startsWith(source.archiveSha256)
    || Object.entries(cmapssSource).some(([key, field]) => source[key] !== field)) return false;
  if (!Array.isArray(value.subsets) || !value.subsets.length || value.subsets.length > cmapssSubsets.length) return false;
  const used = new Set<CmapssSubset>();
  for (const entry of value.subsets) {
    if (!object(entry) || !cmapssSubsets.some(subset => subset === entry.subset) || !object(entry.splits)) return false;
    const subset = entry.subset as CmapssSubset;
    const splits = entry.splits;
    if (used.has(subset) || !datasetSplits.every(split => validArtifact(splits[split], subset, split))) return false;
    used.add(subset);
  }
  return true;
}

export function validSplit(value: unknown, catalog: DatasetCatalog, subset: CmapssSubset, split: DatasetSplit, artifact: SplitArtifact): value is SensorSplitData {
  if (!object(value) || value.schemaVersion !== 1 || value.datasetId !== catalog.source.id
    || value.archiveSha256 !== catalog.source.archiveSha256 || value.subset !== subset || value.split !== split
    || !Array.isArray(value.units) || value.units.length !== artifact.unitCount
    || !Array.isArray(value.groundTruth) || value.groundTruth.length !== artifact.unitCount) return false;

  let count = 0;
  for (let i = 0; i < value.units.length; i++) {
    const unit: unknown = value.units[i];
    const truth: unknown = value.groundTruth[i];
    if (!object(unit) || unit.unitId !== i + 1 || !Array.isArray(unit.observations) || !unit.observations.length) return false;
    let previous = 0;
    for (const observation of unit.observations) {
      if (!object(observation) || !positive(observation.cycle) || observation.cycle <= previous
        || (!previous && observation.cycle !== 1)
        || !object(observation.condition) || !Array.isArray(observation.condition.settings)
        || observation.condition.settings.length !== 3 || !observation.condition.settings.every(finite)
        || !Array.isArray(observation.readings) || observation.readings.length !== cmapssChannels.length
        || !observation.readings.every(finite)) return false;
      previous = observation.cycle;
    }
    if (!object(truth) || truth.unitId !== unit.unitId || truth.atCycle !== previous
      || !Number.isSafeInteger(truth.remainingCycles) || (truth.remainingCycles as number) < 0
      || (split === 'train' && (truth.remainingCycles !== 0 || truth.basis !== 'train-run-to-failure'))
      || (split === 'test' && truth.basis !== 'nasa-test-end-rul')) return false;
    count += unit.observations.length;
  }
  return count === artifact.observationCount;
}

function failed(reason: string): Availability<never> {
  return { status: 'error', reason };
}

export const cmapssReader: DatasetReader = {
  async readCatalog(signal) {
    // The self-contained prototype has no adjacent data directory when opened as a local file.
    if (window.location.protocol === 'file:') return noCatalog;
    try {
      const response = await fetch(`${dataDirectory}/index.json`, { signal, cache: 'no-cache' });
      if (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html'))) return noCatalog;
      if (!response.ok) return failed(`The dataset catalog could not be loaded (HTTP ${response.status}).`);
      const catalog: unknown = await response.json();
      return validCatalog(catalog) ? { status: 'available', data: catalog } : failed('The local dataset catalog failed validation.');
    } catch {
      return failed('The local dataset catalog could not be read.');
    }
  },

  async readSplit(catalog, subset, split, signal) {
    const artifact = catalog.subsets.find(entry => entry.subset === subset)?.splits[split];
    if (!artifact) return { status: 'unavailable', reason: 'This subset and split are not in the local catalog.' };
    if (!crypto.subtle) return failed('Use localhost or HTTPS to verify the imported sensor data.');
    try {
      const response = await fetch(`${dataDirectory}/${catalog.generation}/${subset}-${split}.json`, { signal });
      if (!response.ok) return failed(`The sensor data could not be loaded (HTTP ${response.status}).`);
      const payload = await response.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', payload)), byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash !== artifact.sha256) return failed('The imported sensor file failed its integrity check.');
      const data: unknown = JSON.parse(new TextDecoder().decode(payload));
      return validSplit(data, catalog, subset, split, artifact)
        ? { status: 'available', data }
        : failed('The sensor file does not match the requested subset, split, or schema.');
    } catch {
      return failed('The imported sensor file could not be read.');
    }
  },
};
