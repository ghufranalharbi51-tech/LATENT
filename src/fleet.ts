import { engineSimulationUnits, isSimulationEngine } from '../shared/engine-simulation.ts';
import type { WorkspaceCase, WorkspaceProvenance } from '../shared/operational-contract.ts';

export const fleet = [
  {
    id: 'ENG-001', aircraft: 'AC-101', severity: 'high', risk: 'High risk',
    status: 'EGT anomaly', title: 'High exhaust temperature',
    alert: {
      id: 'ALT-001', title: 'High exhaust gas temperature', date: '02 Nov 2026', flight: 120,
    },
  },
  {
    id: 'ENG-002', aircraft: 'AC-102', severity: 'medium', risk: 'Medium',
    status: 'Vibration elevated', title: 'Vibration above normal range',
    alert: {
      id: 'ALT-002', title: 'Vibration above normal range', date: '01 Nov 2026', flight: 98,
      recordedOutcome: 'Confirmed fault',
    },
  },
  {
    id: 'ENG-003', aircraft: 'AC-103', severity: 'low', risk: 'No alert',
    status: 'No active alert', title: 'No active training alert',
  },
] as const;

export type Engine = {
  id: string; aircraft: string | null; severity: 'high' | 'medium' | 'low'; risk: string;
  status: string; title: string; benchmarkUnit?: number | null; simulation?: true; record?: WorkspaceCase; source?: WorkspaceProvenance['kind'];
  alert?: { id: string; title: string; date: string; createdAt?: string; flight: number | null; recordedOutcome?: string };
};
export type AlertEngine = Engine & { alert: NonNullable<Engine['alert']> };
export function hasAlert(engine: Engine | undefined): engine is AlertEngine {
  return !!engine?.alert;
}
export const alerts = fleet.filter((item): item is Extract<typeof item, { alert: unknown }> => 'alert' in item);

export function engineUnit(engine: Engine | undefined) {
  if (!engine) return;
  return engine.benchmarkUnit !== undefined ? engine.benchmarkUnit ?? undefined
    : isSimulationEngine(engine.id) ? engineSimulationUnits[engine.id] : undefined;
}
