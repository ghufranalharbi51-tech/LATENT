import manifest from './fd001-prediction-manifest.json' with { type: 'json' };
import samples from './fd001-samples.json' with { type: 'json' };

export const engineSimulationUnits = { 'ENG-001': 1, 'ENG-002': 2, 'ENG-003': 3 } as const;
export type SimulationEngineId = keyof typeof engineSimulationUnits;
export const simulationSource = {
  datasetId: 'nasa-cmapss', archiveSha256: manifest.archiveSha256, subset: 'FD001', split: 'test',
} as const;

export function isSimulationEngine(value: unknown): value is SimulationEngineId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(engineSimulationUnits, value);
}

export function engineBenchmarkEvidence(engine: SimulationEngineId) {
  return benchmarkEvidenceForUnit(engineSimulationUnits[engine]);
}

export function benchmarkEvidenceForUnit(unitId: number | undefined) {
  return samples.find(({ input, model }) => input.unitId === unitId && input.datasetId === simulationSource.datasetId
    && input.archiveSha256 === simulationSource.archiveSha256 && input.subset === simulationSource.subset
    && input.split === simulationSource.split && model.version === manifest.modelVersion);
}
