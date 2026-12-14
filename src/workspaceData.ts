import type { WorkspaceCase, WorkspaceMember, WorkspaceObservation, WorkspaceSnapshot } from '../shared/operational-contract.ts';
import { legacySimulationEngine } from '../shared/unified-simulation.ts';
import { isLifecycleTestCase } from '../shared/investigation-lifecycle.ts';
import { verifiedWorkspaceUnit } from '../shared/workspace-benchmark.ts';
import type { AlertEngine, Engine } from './fleet.ts';
import type { ArchiveContext, ArchiveRecord, ArchiveStatus, ArchiveSymptom } from './investigation-archive/archive.ts';
import { completedExperience } from './engineer-profile/experience.ts';
import { alertDetailsLink, alertDetailsPrefix, historyLink } from './detailRoutes.ts';

const dateDisplay = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
export const displayDate = (value: string) => dateDisplay.format(new Date(value));
export const inspectionStatus = { open: 'open', in_progress: 'in-progress', closed: 'resolved' } as const satisfies Record<WorkspaceCase['status'], ArchiveStatus>;
const categorySymptom = { thermal: 'egt', vibration: 'vibration', pressure: 'pressure', performance: 'performance', unclassified: undefined } as const;
const sensorSymptoms: Readonly<Partial<Record<string, ArchiveSymptom>>> = {
  EGT: 'egt', VIB: 'vibration', PRESSURE_INDEX: 'pressure', PERFORMANCE_INDEX: 'performance',
};
export const findingLabels = {
  symptom_not_reproduced: 'Symptom not reproduced', further_inspection_required: 'Further inspection required',
  symptom_cleared_in_demo: 'Symptom cleared in training scenario', not_documented: 'Finding not documented',
  confirmed_fault: 'Confirmed fault', false_alarm: 'False alarm', unsure: 'Unsure',
};
export const verificationLabels = {
  synthetic_followup_only: 'Synthetic follow-up only', not_verified: 'Not verified', verified: 'Verified as recorded',
};
export const eventLabels: Readonly<Partial<Record<string, string>>> = {
  alert_created: 'Alert created', ownership_assigned: 'Lead assigned', inspection_recorded: 'Inspection recorded',
  lead_transferred: 'Lead transferred', collaborator_removed: 'Collaborator removed', case_reopened: 'Investigation reopened',
  case_closed: 'Investigation closed', collaborator_added: 'Collaborator added', assignment_escalated: 'Assignment escalated',
};

// Keep authorized records available to direct case routes and the archive.
export function simulationPresentation(data: WorkspaceSnapshot): WorkspaceSnapshot {
  if (!data.simulation) return data;
  return {
    ...data,
    engines: data.engines.filter(engine => engine.id !== legacySimulationEngine),
    cases: data.cases.filter(item => item.engineId !== legacySimulationEngine),
  };
}

export function toWorkspaceFleet(data: WorkspaceSnapshot) {
  const records = new Map(data.cases.map(item => [item.id, item]));
  const engines: Engine[] = data.engines.map(engine => {
    const record = data.cases.find(item => item.engineId === engine.id && item.currentRead && item.status !== 'closed')
      ?? data.cases.find(item => item.engineId === engine.id && item.currentRead);
    const base: Engine = { id: engine.id, aircraft: null, severity: 'low', risk: 'No alert',
      title: engine.id, status: 'No active alert', benchmarkUnit: verifiedWorkspaceUnit(engine) ?? null, source: data.provenance.kind, simulation: data.simulation };
    return record ? caseAsEngine(base, record) : base;
  });
  const byId = new Map(engines.map(engine => [engine.id, engine]));
  const alerts = data.cases.map(item => caseAsEngine(byId.get(item.engineId)!, item));
  return { engines, alerts, records };
}

function caseAsEngine(engine: Engine, record: WorkspaceCase): AlertEngine {
  const priority = record.priority[0].toUpperCase() + record.priority.slice(1);
  return { ...engine, source: record.training || record.sourceAlertId ? 'synthetic_training' : engine.source, record, severity: record.priority, risk: priority, title: record.title, status: record.title,
    alert: { id: record.id, title: record.title, date: displayDate(record.createdAt), flight: record.flight, createdAt: record.createdAt } };
}

export function observationSensor(observation: WorkspaceObservation) {
  const names: Readonly<Partial<Record<string, string>>> = { EGT: 'Exhaust gas temperature', VIB: 'Engine vibration', PRESSURE_INDEX: 'Pressure index',
    PERFORMANCE_INDEX: 'Performance index' };
  return names[observation.sensor] ?? observation.sensor;
}

export function workspaceContext(item: WorkspaceCase, observations: readonly WorkspaceObservation[] = item.observations): ArchiveContext {
  const primary = categorySymptom[item.category];
  const symptoms = new Set<ArchiveSymptom>(primary ? [primary] : []);
  for (const observation of observations) {
    const symptom = sensorSymptoms[observation.sensor];
    if (symptom) symptoms.add(symptom);
  }
  return { alertId: item.id, engineId: item.engineId, title: item.title, symptoms: [...symptoms] };
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0)).join('').toUpperCase();
}
const participant = (member: WorkspaceMember) => ({ id: member.staffId, name: member.displayName, initials: initials(member.displayName) });
export const recordedCaseId = (alertId: string, number: number) => `${alertId}-inspection-${number}`;

export function workspaceArchive(data: WorkspaceSnapshot): ArchiveRecord[] {
  return data.cases.flatMap(item => {
    const base = {
      ...workspaceContext(item), alertType: categorySymptom[item.category], engineId: item.engineId,
      source: { kind: isLifecycleTestCase(item.id) ? 'synthetic-lifecycle' as const : item.training ? 'synthetic_training' as const : data.provenance.kind, recordId: item.id, recordedAt: item.createdAt },
      investigationHref: item.currentRead ? alertDetailsPrefix + item.id : undefined,
    };
    const activity = item.activity.map(event => ({ at: event.at, actor: event.actorName ?? 'System / actor not documented',
      action: eventLabels[event.kind] ?? event.kind.replace(/_/g, ' ') }));
    const current: ArchiveRecord[] = item.currentRead && item.status !== 'closed' ? [{
      ...base, id: `case-${item.id}`, status: inspectionStatus[item.status], date: item.createdAt,
      observations: item.observations.map(archiveObservation), participants: item.team.map(participant),
      leadId: item.team.find(member => member.role === 'lead')?.staffId, activity,
    }] : [];
    return [...current, ...item.completions.map((snapshot): ArchiveRecord => {
      const observations = item.training || item.sourceAlertId || data.provenance.kind === 'synthetic_training' || item.currentInspection === snapshot.number
        ? item.observations : undefined;
      return {
        ...base, symptoms: workspaceContext(item, observations ?? []).symptoms, id: recordedCaseId(item.id, snapshot.number), date: snapshot.completedAt,
        status: 'resolved', completedAt: snapshot.completedAt, leadId: snapshot.leadId,
        participants: snapshot.team.map(participant), inspectionOutcome: findingLabels[snapshot.finding],
        documentedFinding: findingLabels[snapshot.finding], confirmedCause: snapshot.rootCause ?? undefined,
        maintenanceAction: snapshot.action ?? undefined, verification: verificationLabels[snapshot.verification],
        observations: observations?.map(archiveObservation),
        activity: activity.filter(event => Date.parse(event.at) <= Date.parse(snapshot.completedAt)),
      };
    })];
  });
}

function archiveObservation(sample: WorkspaceObservation) {
  return { id: sample.id, sensor: observationSensor(sample), flight: sample.flight ?? undefined, observedAt: sample.at ?? undefined,
    reading: sample.value, limit: sample.limit ?? undefined, unit: sample.unit, approximate: sample.kind === 'approximate_history' };
}

export function supervisoryActivity(data: WorkspaceSnapshot, staffId: string, alerts: readonly AlertEngine[]) {
  if (data.provenance.kind !== 'operational') return;
  const alertsById = new Map(alerts.map(alert => [alert.alert.id, alert]));
  const supervised = new Set<string>();
  const assignments = new Set<string>();
  const reviewed = new Set<string>();
  const reopened = new Set<string>();
  const activity = data.cases.flatMap(item => {
    const alert = alertsById.get(item.id);
    if (!item.currentRead || item.training || !alert) return [];
    return item.activity.flatMap(event => {
      if (event.origin !== 'authenticated_activity' || event.actorId !== staffId) return [];
      switch (event.kind) {
        case 'ownership_assigned':
        case 'lead_transferred':
        case 'collaborator_added': assignments.add(event.id); break;
        case 'collaborator_removed': break;
        case 'case_closed': reviewed.add(item.id); break;
        case 'case_reopened': reopened.add(item.id); break;
        default: return [];
      }
      supervised.add(item.id);
      return [{ id: event.id, alertId: item.id, at: event.at, href: alertDetailsLink(alert),
        label: (isLifecycleTestCase(item.id) ? 'Synthetic test · ' : '') + eventLabels[event.kind] }];
    });
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)).slice(0, 5);
  return { supervised: supervised.size, assignments: assignments.size, reviewed: reviewed.size,
    reopened: reopened.size, activity, simulation: data.simulation === true };
}

export function operationalExperience(data: WorkspaceSnapshot, staffId: string, alerts: readonly AlertEngine[]) {
  if (data.provenance.kind !== 'operational') return;
  const cases = new Map(alerts.map(alert => [alert.alert.id, alert]));
  const active = data.cases.flatMap(item => {
    const member = item.team.find(member => member.staffId === staffId);
    const alert = cases.get(item.id);
    return !item.training && item.status === 'in_progress' && member && alert
      ? [{ item: alert, role: member.role === 'lead' ? 'Lead' : 'Collaborator', status: 1 as const }] : [];
  });
  const completed = completedExperience(workspaceArchive(data).filter(item => item.source?.kind ===
    (data.simulation ? 'synthetic-lifecycle' : 'operational')), staffId);
  const activity = data.cases.flatMap(item => item.activity.flatMap(event => {
    if (item.training || event.origin !== 'authenticated_activity' || (event.actorId !== staffId && event.subjectId !== staffId)) return [];
    const alert = cases.get(item.id);
    if (!alert) return [];
    const snapshot = item.completions.find(entry => entry.completedAt === event.at);
    const href = snapshot && event.kind === 'case_closed'
      ? `${historyLink(alert)}?case=${recordedCaseId(item.id, snapshot.number)}&view=full` : alertDetailsLink(alert);
    return [{ id: event.id, alertId: item.id, at: event.at, href, label: (isLifecycleTestCase(item.id) ? 'Synthetic test · ' : '') + (eventLabels[event.kind] ?? event.kind.replace(/_/g, ' ')) }];
  })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)).slice(0, 5);
  return { active, completed, activity, simulation: data.simulation === true };
}
