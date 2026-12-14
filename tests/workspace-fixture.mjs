import { simulationSource } from '../shared/engine-simulation.ts';

export const fixtureCase = {
  id: 'ALT-001', engineId: 'ENG-001', title: 'Documented EGT event', category: 'thermal', priority: 'high',
  createdAt: '2026-12-04T11:55:00Z', flight: 120, currentRead: true, status: 'in_progress',
  assignedAt: '2026-12-04T12:00:00Z', deadline: null, currentInspection: null,
  team: [{ staffId: 'TEST-001', displayName: 'Rana Example', role: 'lead', joinedAt: '2026-12-04T12:00:00Z' }],
  observations: [{ id: 'E-1', sensor: 'EGT', unit: '°C', value: 708, limit: 680, flight: 120,
    at: null, kind: 'recorded_operational' }],
  completions: [], activity: [],
};
export const fixtureWorkspace = {
  status: 'available', provenance: {
    datasetKey: 'identity_browser_fixture', kind: 'operational', version: null, snapshotAt: null, sourceDigest: null,
  },
  engines: [{ id: 'ENG-001', identity: 'registered', benchmark: { ...simulationSource, unitId: 1, verificationReference: 'fixture' } }],
  cases: [fixtureCase],
};

export function trainingSnapshot() {
  return {
    ...fixtureWorkspace, provenance: { datasetKey: 'latent_synthetic_v1', kind: 'synthetic_training', version: '1.0',
      snapshotAt: '2026-12-04T12:00:00Z', sourceDigest: 'bb14fc6ae62442042d848e72424c9f7ebb8ab01e640371231cb46e228896a074' },
    cases: [{ ...fixtureCase, observations: fixtureCase.observations.map(sample => ({ ...sample, kind: 'observed_demo' })) }],
  };
}
