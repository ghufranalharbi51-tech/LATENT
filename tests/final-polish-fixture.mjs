import { fixtureCase, fixtureWorkspace } from './workspace-fixture.mjs';
import { engineSimulationUnits } from '../shared/engine-simulation.ts';

const engines = Array.from({ length: 6 }, (_, index) => {
  const id = `ENG-00${index + 1}`;
  const unitId = engineSimulationUnits[id];
  return { ...fixtureWorkspace.engines[0], id,
    benchmark: unitId ? { ...fixtureWorkspace.engines[0].benchmark, unitId } : null };
});
const thermal = {
  ...fixtureCase, id: 'LIFE-TEST-ALT-001', sourceAlertId: 'ALT-001',
  title: 'Documented thermal excursion requiring review',
  observations: fixtureCase.observations.map(sample => ({ ...sample, kind: 'observed_demo' })),
};
const pressure = {
  ...thermal, id: 'LIFE-TEST-ALT-048', sourceAlertId: 'ALT-048', category: 'pressure',
  title: 'Pressure fluctuation with recurring indication during the recorded flight',
  createdAt: '2026-12-05T11:55:00Z', team: [], status: 'open', assignedAt: null, observations: [],
};
const legacy = {
  ...pressure, id: 'LIFE-TEST-001', sourceAlertId: undefined, engineId: 'LIFE-TEST-ENGINE',
  title: 'Legacy workflow exercise with extended diagnostic title', createdAt: '2026-12-04T11:55:00Z',
};
export const finalPolishWorkspace = {
  ...fixtureWorkspace, simulation: true,
  provenance: { ...fixtureWorkspace.provenance, datasetKey: 'phase4_development' },
  engines: [...engines, { id: legacy.engineId, identity: 'fictional', benchmark: null }],
  cases: [pressure, thermal, legacy],
};
