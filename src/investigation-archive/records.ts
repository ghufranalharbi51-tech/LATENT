import { previewEngineers } from '../alert-investigation/fixtures.ts';
import type { Investigation } from '../alert-investigation/model.ts';
import { evidenceRecords } from '../detailRoutes.ts';
import { alerts, hasAlert, type AlertEngine } from '../fleet.ts';
import { alertSensorEvidence } from '../sensorEvidence.ts';
import { archiveStatusLabels, type ArchiveContext, type ArchiveObservation, type ArchiveRecord, type ArchiveStatus, type ArchiveSymptom } from './archive.ts';

export type ReviewInvestigations = Partial<Record<AlertEngine['alert']['id'], Investigation>>;
export const archiveCompletionId = (alertId: string, index: number) => `review-${alertId}-${index + 1}`;

export const alertTypes: Readonly<Partial<Record<string, ArchiveSymptom>>> = { 'ALT-001': 'egt', 'ALT-002': 'vibration' };
const reviewStatuses: Record<Investigation['status'], ArchiveStatus> = { 0: 'open', 1: 'in-progress', 2: 'resolved' };

export function archiveContext(item: AlertEngine): ArchiveContext {
  const evidence = alertSensorEvidence(item.alert.id);
  const primary = alertTypes[item.alert.id];
  return {
    alertId: item.alert.id,
    engineId: item.id,
    title: item.alert.title,
    symptoms: evidence?.readings.map(reading => reading.id) ?? (primary ? [primary] : []),
  };
}

function isoScenarioDate(date: string) {
  return new Date(`${date} 00:00:00 UTC`).toISOString().slice(0, 10);
}

function alertObservations(item: AlertEngine): readonly ArchiveObservation[] | undefined {
  const evidence = alertSensorEvidence(item.alert.id);
  if (!evidence) return;
  const prior = evidence.history.observations.filter(sample => sample.step !== item.alert.flight).map(sample => ({
    flight: sample.step, sensor: evidence.readings[0].name, reading: sample.value, limit: evidence.history.threshold,
    unit: evidence.readings[0].unit, approximate: 'approximate' in sample && sample.approximate,
  }));
  return [...prior, ...evidence.readings.map(reading => ({
    flight: item.alert.flight ?? undefined, sensor: reading.name, reading: reading.observed, limit: reading.limit, unit: reading.unit,
  }))];
}

function participantsFor(leadId?: string, collaboratorIds: readonly string[] = []) {
  return [leadId, ...collaboratorIds].flatMap(id => {
    const person = previewEngineers.find(person => person.id === id);
    return person ? [{ id: person.id, name: person.name, initials: person.initials }] : [];
  });
}

function archiveActivity(events: Investigation['events']) {
  const name = (id: string) => previewEngineers.find(person => person.id === id)?.name ?? id;
  return events.map(({ at, actorId, command, state }) => {
    const action = command.kind === 'status' ? archiveStatusLabels[reviewStatuses[state.status]]
      : command.kind === 'outcome' ? `Inspection outcome recorded · ${command.outcome}`
      : `${{ add: 'Collaborator added', remove: 'Collaborator removed', reassign: 'Lead reassigned' }[command.kind]} · ${name(command.engineerId)}`;
    return { at, actor: name(actorId), action };
  });
}

export function buildArchive(investigations: ReviewInvestigations): ArchiveRecord[] {
  const historical: ArchiveRecord[] = evidenceRecords.map(record => {
    const item = hasAlert(record.engine) ? record.engine : undefined;
    const type = item && alertTypes[item.alert.id];
    return {
      id: `history-${record.id}`, alertId: record.id, engineId: record.engine.id,
      title: item?.alert.title ?? 'Historical investigation', date: isoScenarioDate(record.date), status: 'unrecorded',
      source: { kind: 'illustrative-history', recordId: record.id },
      alertType: type, symptoms: type ? [type] : [], inspectionOutcome: record.outcome,
      participants: [{ id: record.engineer.name, name: record.engineer.name,
        initials: record.engineer.name.split(/\s+/).map(part => part.charAt(0)).slice(0, 2).join('') }],
    };
  });

  return [...historical, ...alerts.flatMap(item => {
    const context = archiveContext(item);
    const date = isoScenarioDate(item.alert.date);
    const investigation = investigations[item.alert.id];
    const base = {
      ...context, alertType: alertTypes[item.alert.id], observations: alertObservations(item),
      evidenceNote: alertSensorEvidence(item.alert.id)?.history.gap,
    };
    const records: ArchiveRecord[] = [];

    if (investigation?.status !== 2 && (item.alert.id === 'ALT-001' || investigation?.status === 1)) {
      const inReview = investigation?.status === 1;
      records.push({
        ...base, id: `alert-${item.alert.id}`, date, status: reviewStatuses[investigation?.status ?? 0],
        source: { kind: inReview ? 'review-active' : 'training-alert', recordId: item.alert.id },
        inspectionOutcome: investigation?.outcome, leadId: investigation?.leadId,
        participants: participantsFor(investigation?.leadId, investigation?.collaboratorIds),
        activity: investigation && archiveActivity(investigation.events),
      });
    }

    investigation?.events.forEach(({ at, state, command }, index) => {
      if (command.kind !== 'status' || command.target !== 2 || state.status !== 2) return;
      records.push({
        ...base, id: archiveCompletionId(item.alert.id, index), date: at.slice(0, 10), status: 'resolved',
        source: { kind: 'review-completion', recordId: item.alert.id, recordedAt: date },
        completedAt: at, inspectionOutcome: state.outcome, leadId: state.leadId,
        participants: participantsFor(state.leadId, state.collaboratorIds),
        activity: archiveActivity(investigation.events.slice(0, index + 1)),
      });
    });
    return records;
  })];
}
