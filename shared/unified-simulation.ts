import manifest from '../docs/phase4/unified-simulation/manifest.json' with { type: 'json' };
import type { WorkspaceCase } from './operational-contract.ts';

export const reviewedSimulationMappings = manifest.mapping;

export const legacySimulationEngine = 'LIFE-TEST-ENGINE';

export function sourceForOverlay(id: string) {
  return reviewedSimulationMappings.find(item => item.simulationAlertId === id);
}

export function mappedSimulationCase(overlay: WorkspaceCase, source: WorkspaceCase): WorkspaceCase | undefined {
  const mapping = sourceForOverlay(overlay.id);
  if (!mapping || overlay.sourceAlertId !== source.id || mapping.sourceAlertId !== source.id || mapping.engineId !== overlay.engineId
    || source.engineId !== overlay.engineId || source.category !== overlay.category
    || source.priority !== overlay.priority || source.observations.length !== mapping.observationCount
    || source.status === 'closed') return;
  return { ...overlay, sourceAlertId: source.id,
    observations: overlay.currentRead ? source.observations : [] };
}

export function unresolvedHighPriority(item: WorkspaceCase) {
  if (item.priority !== 'high' || item.status !== 'closed') return false;
  const latest = item.completions[item.completions.length - 1];
  return !latest || latest.verification !== 'verified'
    || !['confirmed_fault', 'false_alarm', 'symptom_not_reproduced'].includes(latest.finding);
}
