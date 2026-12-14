import manifest from '../../shared/fd001-prediction-manifest.json' with { type: 'json' };
import type { Availability, ModelPrediction, PredictionReader, UnitIdentity } from './contracts.ts';

const modelName = 'LATENT GAT + GRU RUL';
const firstCycle = 10;
type Input = ModelPrediction['input'];
type Split = 'train' | 'test';
type FleetForecasts = Record<string, number[]>;

export type RulHistory = {
  input: UnitIdentity;
  firstCycle: number;
  values: readonly number[];
  model: ModelPrediction['model'];
  inference: ModelPrediction['inference'];
};

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function readRulArtifact(value: unknown, split: Split): FleetForecasts | undefined {
  const artifact = object(value);
  const identity = object(artifact?.identity);
  const model = object(artifact?.model);
  const units = object(artifact?.units);
  if (artifact?.schemaVersion !== 1 || artifact.firstCycle !== firstCycle || !units
    || identity?.datasetId !== 'nasa-cmapss' || identity.archiveSha256 !== manifest.archiveSha256
    || identity.subset !== 'FD001' || identity.split !== split
    || model?.name !== modelName || model.version !== manifest.modelVersion
    || Object.keys(units).length !== 100) return;
  for (let id = 1; id <= 100; id++) {
    const readings = units[id];
    if (!Array.isArray(readings) || !readings.length
      || readings.some(value => !Number.isFinite(value) || value < 0 || value > 125)) return;
  }
  return units as FleetForecasts;
}

export const rulArchiveSha256 = manifest.archiveSha256;

export function createPredictionReader(fetchAsset: typeof fetch = fetch): PredictionReader & {
  readRulHistory(input: UnitIdentity): Promise<Availability<RulHistory>>;
} {
  const cache = new Map<Split, Promise<FleetForecasts>>();

  function load(split: Split) {
    const cached = cache.get(split);
    if (cached) return cached;
    const pending = (async () => {
      const response = await fetchAsset(`./data/rul/FD001-${split}.json`);
      if (!response.ok) throw new Error('Missing predictions');
      const bytes = await response.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('');
      if (hash !== manifest.splits[split]) throw new Error('Prediction asset failed integrity verification');
      const units = readRulArtifact(JSON.parse(new TextDecoder().decode(bytes)), split);
      if (!units) throw new Error('Invalid prediction shape');
      return units;
    })().catch(error => {
      cache.delete(split);
      throw error;
    });
    cache.set(split, pending);
    return pending;
  }

  async function readRulHistory(input: UnitIdentity): Promise<Availability<RulHistory>> {
    if (input.datasetId !== 'nasa-cmapss' || input.subset !== 'FD001' || input.archiveSha256 !== manifest.archiveSha256
      || (input.split !== 'train' && input.split !== 'test')
      || typeof input.unitId !== 'number' || !Number.isInteger(input.unitId) || input.unitId < 1 || input.unitId > 100) {
      return { status: 'unavailable', reason: 'No model estimates for this archive, split and unit.' };
    }
    try {
      const units = await load(input.split);
      return { status: 'available', data: {
        input, firstCycle, values: units[input.unitId],
        model: { name: modelName, version: manifest.modelVersion },
        inference: { timestamp: manifest.timestamp, context: 'Precomputed FD001 simulator estimate, ten-cycle window' },
      } };
    } catch {
      return { status: 'error', reason: 'The FD001 model estimates could not be loaded or verified.' };
    }
  }

  return {
    readRulHistory,
    async readPredictions(input: Input) {
      if (!Number.isInteger(input.cycle) || input.cycle < firstCycle) {
        return { status: 'unavailable', reason: 'No model estimate for this archive, split, unit and ten-cycle window.' };
      }
      const history = await readRulHistory(input);
      if (history.status !== 'available') return history;
      const { firstCycle: start, values, model, inference } = history.data;
      const value = values[input.cycle - start];
      if (value === undefined) return { status: 'unavailable', reason: 'No model estimate for the selected cycle.' };
      return { status: 'available', data: [{ input, model, inference, type: 'rul', value, unit: 'cycles' }] };
    },
  };
}

export const rulPredictionReader = createPredictionReader();
