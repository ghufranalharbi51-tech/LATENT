import type { InvestigationEngineer } from './model.ts';

export const previewEngineers = [
  { id: 'sarah', name: 'Eng. Sarah', initials: 'SA', eligible: true },
  { id: 'ahmad', name: 'Eng. Ahmad', initials: 'AM', eligible: true },
  { id: 'maya', name: 'Eng. Maya', initials: 'MA', eligible: true },
  { id: 'viewer', name: 'Read-only reviewer', initials: 'RO', eligible: false },
] as const satisfies readonly InvestigationEngineer[];

export const escalationScenarios = ['remaining', 'overdue', 'unavailable'] as const;
export type EscalationScenario = (typeof escalationScenarios)[number];

export const escalationFixtures: Record<EscalationScenario, { label: string; remainingSeconds: number | null }> = {
  remaining: { label: 'Time remaining', remainingSeconds: 272 },
  overdue: { label: 'Deadline passed', remainingSeconds: -150 },
  unavailable: { label: 'Deadline unavailable', remainingSeconds: null },
};

export function escalationReadout(scenario: EscalationScenario) {
  const { remainingSeconds } = escalationFixtures[scenario];
  if (remainingSeconds == null) return 'Unavailable';
  if (remainingSeconds <= 0) return 'Overdue';
  const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const seconds = String(remainingSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}
