import { readEngineerRecommendations, type EngineerRecommendation } from './engineer-recommendations.ts';
import { isAvailability, type ProfileAvailability } from './identity-contract.ts';
import { record } from './decision-contract.ts';
import { recordIdPattern } from './operational-contract.ts';

export const lifecyclePath = '/api/investigation-lifecycle';
export const isLifecycleTestCase = (id: string) => id.startsWith('LIFE-TEST-');

export const teamActions = ['assign', 'transfer_lead', 'add_collaborator', 'remove_collaborator'] as const;
export const lifecycleActions = [...teamActions, 'record_inspection', 'close', 'reopen'] as const;
export const lifecycleFindings = ['unsure', 'further_inspection_required', 'symptom_not_reproduced', 'confirmed_fault', 'false_alarm'] as const;
export type LifecycleAction = typeof lifecycleActions[number];
export type LifecycleFinding = typeof lifecycleFindings[number];

export type LifecycleCommand =
  | { kind: typeof teamActions[number]; targetStaffId: string }
  | { kind: 'record_inspection'; finding: LifecycleFinding; verification: 'verified' | 'not_verified';
      evidenceReference?: string; rootCause?: string; maintenanceAction?: string }
  | { kind: 'close' | 'reopen' };
export type LifecycleInspection = {
  number: number; recordedAt: string; recordedBy: string; finding: LifecycleFinding | 'not_documented' | 'symptom_cleared_in_demo';
  verification: 'not_verified' | 'verified'; evidenceReference: string | null;
  rootCause: string | null; maintenanceAction: string | null;
};
export type LifecycleView = {
  revision: number; actions: LifecycleAction[];
  candidates: { staffId: string; name: string; availability?: ProfileAvailability | null }[];
  inspections: LifecycleInspection[];
  recommendations?: EngineerRecommendation[] | null;
  simulationRecommendations?: { staffId: string; specialty: 'thermal' | 'vibration' | 'pressure' | 'performance';
    relevantCompletions: number; activeCases: number }[];
};

const operationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const includes = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && values.some(item => item === value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const isId = (value: unknown): value is string => typeof value === 'string' && recordIdPattern.test(value);
const isRevision = (value: unknown): value is number => typeof value === 'number'
  && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;

export function readLifecycleRequest(body: unknown) {
  const input = record(body);
  if (!input || !exactKeys(input, ['alertId', 'revision', 'operationId', 'command'])
    || !isId(input.alertId) || !isRevision(input.revision)
    || typeof input.operationId !== 'string' || !operationIdPattern.test(input.operationId)) return;
  const command = record(input.command);
  if (!command || !includes(lifecycleActions, command.kind)) return;
  const kind = command.kind;
  if (includes(teamActions, kind) && (!exactKeys(command, ['kind', 'targetStaffId']) || !isId(command.targetStaffId))) return;
  if ((kind === 'close' || kind === 'reopen') && !exactKeys(command, ['kind'])) return;
  if (kind === 'record_inspection') {
    const textLimits = { evidenceReference: 240, rootCause: 480, maintenanceAction: 800 };
    if (!exactKeys(command, ['kind', 'finding', 'verification', ...Object.keys(textLimits)])
      || !includes(lifecycleFindings, command.finding) || !includes(['verified', 'not_verified'], command.verification)
      || Object.entries(textLimits).some(([key, limit]) => command[key] !== undefined
        && (typeof command[key] !== 'string' || command[key].length > limit || /[\u0000-\u001f\u007f]/.test(command[key])))) return;
  }
  return { alertId: input.alertId, revision: input.revision, operationId: input.operationId, command };
}

export function readLifecycleView(raw: unknown): LifecycleView | undefined {
  const value = record(raw);
  if (!value || !isRevision(value.revision) || !Array.isArray(value.actions)
    || !value.actions.every(action => includes(lifecycleActions, action))
    || !Array.isArray(value.candidates) || !Array.isArray(value.inspections)) return;
  const candidates: LifecycleView['candidates'] = [];
  for (const candidate of value.candidates) {
    const member = record(candidate);
    if (!member || !isId(member.staffId) || typeof member.name !== 'string') return;
    const availability = member.availability;
    if (availability !== undefined && availability !== null && !isAvailability(availability)) return;
    candidates.push({ staffId: member.staffId, name: member.name, ...(availability !== undefined && { availability }) });
  }
  const inspections = [];
  for (const item of value.inspections) {
    const reading = record(item);
    if (!reading || !isRevision(reading.number) || reading.number < 1
      || typeof reading.recordedBy !== 'string' || typeof reading.recordedAt !== 'string'
      || !Number.isFinite(Date.parse(reading.recordedAt))
      || !includes([...lifecycleFindings, 'not_documented', 'symptom_cleared_in_demo'] as const, reading.finding)
      || !includes(['verified', 'not_verified'] as const, reading.verification)) return;
    const { number, recordedBy, recordedAt, finding, verification, evidenceReference, rootCause, maintenanceAction } = reading;
    if (!nullableString(evidenceReference) || !nullableString(rootCause) || !nullableString(maintenanceAction)) return;
    inspections.push({ number, recordedBy, recordedAt, finding, verification, evidenceReference, rootCause, maintenanceAction });
  }
  const recommendations = value.recommendations === undefined ? undefined
    : readEngineerRecommendations(value.recommendations)?.filter(option =>
      candidates.some(candidate => candidate.staffId === option.staffId)) ?? null;
  const simulation: NonNullable<LifecycleView['simulationRecommendations']> = [];
  if (value.simulationRecommendations !== undefined) {
    if (!Array.isArray(value.simulationRecommendations) || value.simulationRecommendations.length > 3) return;
    for (const raw of value.simulationRecommendations) {
      const entry = record(raw);
      if (!entry || !isId(entry.staffId) || !includes(['thermal','vibration','pressure','performance'] as const, entry.specialty)
        || !isRevision(entry.activeCases) || !isRevision(entry.relevantCompletions)
        || !candidates.some(item => item.staffId === entry.staffId)
        || simulation.some(item => item.staffId === entry.staffId)) return;
      simulation.push({ staffId: entry.staffId, specialty: entry.specialty, activeCases: entry.activeCases,
        relevantCompletions: entry.relevantCompletions });
    }
  }
  return { revision: value.revision, actions: value.actions, candidates, inspections,
    ...(value.simulationRecommendations !== undefined && { simulationRecommendations: simulation }),
    ...(recommendations !== undefined && { recommendations }) };
}

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}
