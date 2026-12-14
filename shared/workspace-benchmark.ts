import { simulationSource } from './engine-simulation.ts';
import type { WorkspaceEngine } from './operational-contract.ts';

export function verifiedWorkspaceUnit(engine: WorkspaceEngine) {
  const { benchmark } = engine;
  if (benchmark && benchmark.datasetId === simulationSource.datasetId && benchmark.subset === simulationSource.subset
    && benchmark.split === simulationSource.split && benchmark.archiveSha256 === simulationSource.archiveSha256
    && Number.isInteger(benchmark.unitId) && benchmark.unitId >= 1 && benchmark.unitId <= 100) {
    return benchmark.unitId;
  }
}
