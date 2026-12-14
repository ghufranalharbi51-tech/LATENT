import { isLifecycleTestCase } from '../../shared/investigation-lifecycle.ts';

export const symptomLabels = { egt: 'EGT exceedance', vibration: 'Vibration', pressure: 'Pressure deviation', performance: 'Performance deviation' } as const;
export const alertSignalLabels = { egt: 'EGT', vibration: 'Vibration', pressure: 'Pressure', performance: 'Performance' } as const;
export type ArchiveSymptom = keyof typeof symptomLabels;
export type ArchiveStatus = 'open' | 'in-progress' | 'resolved' | 'unrecorded';
export const archiveStatusLabels: Record<ArchiveStatus, string> = {
  open: 'Open', 'in-progress': 'In progress', resolved: 'Closed', unrecorded: 'Status not recorded',
};

type Participant = { id: string; name: string; initials: string };
export type ArchiveObservation = { id?: string; sensor: string; flight?: number; observedAt?: string; reading: number; limit?: number; unit: string; approximate?: boolean };

export type ArchiveRecord = {
  id: string;
  alertId: string;
  engineId: string;
  title: string;
  date: string;
  status: ArchiveStatus;
  source: {
    kind: 'training-alert' | 'illustrative-history' | 'review-active' | 'review-completion' | 'synthetic_training' | 'operational' | 'synthetic-lifecycle';
    recordId: string;
    recordedAt?: string;
  };
  alertType?: ArchiveSymptom;
  symptoms: readonly ArchiveSymptom[];
  observations?: readonly ArchiveObservation[];
  evidenceNote?: string;
  inspectionOutcome?: string;
  documentedFinding?: string;
  confirmedCause?: string;
  maintenanceAction?: string;
  verification?: string;
  leadId?: string;
  participants: readonly Participant[];
  completedAt?: string;
  investigationHref?: string;
  activity?: readonly { at: string; actor: string; action: string }[];
};

export function isConnectedArchiveRecord(record: ArchiveRecord) {
  return ['synthetic_training', 'operational', 'synthetic-lifecycle'].includes(record.source.kind);
}

export type ArchiveContext = { alertId: string; engineId: string; title: string; symptoms: readonly ArchiveSymptom[] };
export type ArchiveMatch = { symptoms: readonly ArchiveSymptom[]; sameEngine: boolean };
export type ArchiveEntry = { record: ArchiveRecord; match?: ArchiveMatch };
export type ArchiveFilters = { query: string; engine: string; type: string; status: string; from: string; to: string };
export type ArchiveSort = 'newest' | 'oldest' | 'relevance';

export const emptyFilters: ArchiveFilters = { query: '', engine: '', type: '', status: '', from: '', to: '' };

export function matchArchiveCase(record: ArchiveRecord, context: ArchiveContext): ArchiveMatch | undefined {
  if ((record.source.kind === 'synthetic-lifecycle') !== isLifecycleTestCase(context.alertId)) return;
  const historical = record.source.kind === 'illustrative-history' || record.source.kind === 'review-completion'
    || (isConnectedArchiveRecord(record) && record.status === 'resolved');
  if (record.alertId === context.alertId || !historical) return;
  const symptoms = context.symptoms.filter(symptom => record.symptoms.includes(symptom));
  if (symptoms.length === 0) return;
  return { symptoms, sameEngine: record.engineId === context.engineId };
}

export function describeMatch({ symptoms, sameEngine }: ArchiveMatch, connected = false) {
  const engine = sameEngine ? 'Same engine · ' : '';
  if (connected) {
    const signals = symptoms.map(symptom => alertSignalLabels[symptom]).join(' and ');
    return `${engine}Shared alert signals · ${signals}`;
  }
  const symptomsText = symptoms.map(symptom => symptom === 'vibration' ? 'vibration' : symptomLabels[symptom]).join(' and ');
  return `${engine}Matching ${symptomsText} ${symptoms.length === 1 ? 'symptom' : 'symptoms'}`;
}

function searchTerms(value: string) {
  return value.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
}

function searchable(record: ArchiveRecord) {
  const labels = isConnectedArchiveRecord(record) ? alertSignalLabels : symptomLabels;
  return searchTerms([record.id, record.alertId, record.engineId, record.title, record.inspectionOutcome,
    record.documentedFinding, record.confirmedCause, record.maintenanceAction, record.verification,
    ...record.symptoms.map(symptom => labels[symptom]), ...record.participants.map(person => person.name),
  ].join(' '));
}

export function findArchiveCases(records: readonly ArchiveRecord[], filters: ArchiveFilters, sort: ArchiveSort, context?: ArchiveContext) {
  const query = searchTerms(filters.query);
  const entries: ArchiveEntry[] = [];
  for (const record of records) {
    if ((filters.engine && record.engineId !== filters.engine)
      || (filters.type && record.alertType !== filters.type)
      || (filters.status && record.status !== filters.status)
      || (filters.from && record.date.slice(0, 10) < filters.from)
      || (filters.to && record.date.slice(0, 10) > filters.to)) continue;
    const match = context && matchArchiveCase(record, context);
    if (context && !match) continue;
    if (query.length) {
      const words = searchable(record);
      if (!query.every(term => words.some(word => word.includes(term)))) continue;
    }
    entries.push({ record, match });
  }
  return entries.sort((a, b) => {
    if (sort === 'relevance' && a.match && b.match) {
      const difference = b.match.symptoms.length - a.match.symptoms.length || Number(b.match.sameEngine) - Number(a.match.sameEngine);
      if (difference) return difference;
    }
    const first = a.record.completedAt ?? a.record.date;
    const second = b.record.completedAt ?? b.record.date;
    return (sort === 'oldest' ? first.localeCompare(second) : second.localeCompare(first)) || a.record.id.localeCompare(b.record.id);
  });
}
