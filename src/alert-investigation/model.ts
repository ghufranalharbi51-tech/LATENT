import { handlingActions, type HandlingStatus } from '../handlingWorkflow.ts';

export const inspectionOutcomes = ['Confirmed fault', 'False alarm', 'Unsure'] as const;
export type InspectionOutcome = (typeof inspectionOutcomes)[number];

export type InvestigationEngineer = {
  id: string;
  name: string;
  initials: string;
  eligible: boolean;
};

type InvestigationState = {
  status: HandlingStatus;
  leadId?: string;
  collaboratorIds: readonly string[];
  outcome?: InspectionOutcome;
};

export type InvestigationCommand =
  | { kind: 'status'; target: HandlingStatus; outcome?: InspectionOutcome }
  | { kind: 'outcome'; outcome: InspectionOutcome }
  | { kind: 'add' | 'remove' | 'reassign'; engineerId: string };

type InvestigationEvent = {
  at: string;
  actorId: string;
  command: InvestigationCommand;
  state: InvestigationState;
};

export type Investigation = InvestigationState & { events: readonly InvestigationEvent[] };
type Change = { record: Investigation } | { error: string };

export const unassignedInvestigation: Investigation = { status: 0, collaboratorIds: [], events: [] };
export const investigationStatus = ['Open', 'In progress', 'Closed'] as const;

export function canManageInvestigation(record: Investigation, actor: InvestigationEngineer) {
  return actor.eligible && (record.status === 0 || record.leadId === actor.id);
}

export function applyInvestigationCommand(record: Investigation, actor: InvestigationEngineer,
  roster: readonly InvestigationEngineer[], command: InvestigationCommand, at: string): Change {
  const actingEngineer = roster.find(person => person.id === actor.id);
  if (!actingEngineer || !canManageInvestigation(record, actingEngineer)) {
    return { error: 'This preview role cannot change the investigation.' };
  }
  const { events, ...state } = record;
  let next: InvestigationState;

  if (command.kind === 'status') {
    if (!handlingActions(record.status).some(action => action.target === command.target)) {
      return { error: 'This status change is unavailable for the current investigation.' };
    }
    if (command.target === 0) {
      next = { status: 0, collaboratorIds: [] };
    } else if (command.target === 1) {
      next = { ...state, status: 1, leadId: state.leadId ?? actor.id };
    } else {
      const outcome = command.outcome ?? record.outcome;
      if (!outcome || !inspectionOutcomes.includes(outcome)) return { error: 'Choose an inspection outcome to resolve the investigation.' };
      next = { ...state, status: 2, outcome };
    }
  } else {
    if (state.status !== 1) return { error: 'Start or reopen the investigation before editing it.' };
    if (command.kind === 'outcome') {
      if (!inspectionOutcomes.includes(command.outcome)) return { error: 'Choose a valid inspection outcome.' };
      if (state.outcome === command.outcome) return { record };
      next = { ...state, outcome: command.outcome };
    } else {
      const engineer = roster.find(person => person.id === command.engineerId && person.eligible);
      if (!engineer || engineer.id === state.leadId) return { error: 'Choose an eligible engineer other than the current lead.' };
      const added = state.collaboratorIds.includes(engineer.id);
      const others = state.collaboratorIds.filter(id => id !== engineer.id);
      if (command.kind === 'reassign') {
        next = { ...state, leadId: engineer.id, collaboratorIds: state.leadId ? [...others, state.leadId] : others };
      } else if (command.kind === 'add' && !added) {
        next = { ...state, collaboratorIds: [...others, engineer.id] };
      } else if (command.kind === 'remove' && added) {
        next = { ...state, collaboratorIds: others };
      } else {
        return { error: 'This engineer’s membership has already changed.' };
      }
    }
  }
  return { record: { ...next, events: [...events, { at, actorId: actor.id, command, state: next }] } };
}
