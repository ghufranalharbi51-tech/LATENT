import { alerts, fleet, hasAlert, type AlertEngine, type Engine } from './fleet.ts';

export const engineDetailsPrefix = '#engine-details/';
export const alertDetailsPrefix = '#alert-details/';
export const historyPrefix = '#alert-history/';
export const evidencePrefix = '#alert-evidence/';
export const assistantPrefix = '#decision-assistant/';

export const assistantLink = (engine: Engine) => assistantPrefix + engine.id;
export const engineDetailsLink = (engine: Engine) => engineDetailsPrefix + engine.id;

export function resolveEngineDetailsRoute(hash: string, engines: readonly Engine[] = fleet) {
  const [path, query] = hash.split('?', 2);
  return {
    engine: engines.find(item => engineDetailsLink(item) === path),
    sensor: new URLSearchParams(query).get('sensor') ?? undefined,
  };
}
export const alertDetailsLink = (item: AlertEngine) => alertDetailsPrefix + item.alert.id;
export const alertEnginePrefix = alertDetailsPrefix + 'engine/';

export const alertNavigationLink = (engine: Engine) =>
  hasAlert(engine) ? alertDetailsLink(engine) : alertEnginePrefix + engine.id;

export function resolveAlertRoute(hash: string, engines: readonly Engine[] = fleet, records: readonly AlertEngine[] = alerts) {
  const alert = records.find(item => alertDetailsLink(item) === hash);
  const engine = engines.find(item => alertEnginePrefix + item.id === hash);
  return { alert, engine };
}

export const historyLink = (item?: AlertEngine) => historyPrefix + (item?.alert.id ?? '');
export const similarCasesLink = (item: AlertEngine) => `${historyLink(item)}?filter=similar`;

export function resolveHistoryRoute(hash: string, records: readonly AlertEngine[] = alerts) {
  const [path, query] = hash.split('?', 2);
  return {
    alert: records.find(item => historyLink(item) === path),
    similar: new URLSearchParams(query).get('filter') === 'similar',
  };
}
export const evidenceLink = (record: EvidenceRecord) => evidencePrefix + record.id;

export type EvidenceRecord = {
  id: string;
  engine: Engine;
  date: string;
  priority: 'Medium' | 'Low';
  outcome: string;
  engineer: { name: string; employeeId: string; email: string };
};

const [, mediumAlert, lowEngine] = fleet;

export const evidenceRecords: readonly EvidenceRecord[] = [
  {
    id: mediumAlert.alert.id,
    engine: mediumAlert,
    date: mediumAlert.alert.date,
    priority: 'Medium',
    outcome: mediumAlert.alert.recordedOutcome,
    engineer: { name: 'Engineer A', employeeId: 'ENG-1042 (sample)', email: 'engineer.a@example.com (sample)' },
  },
  {
    id: 'ALT-003',
    engine: lowEngine,
    date: '28 Oct 2026',
    priority: 'Low',
    outcome: 'False alarm',
    engineer: { name: 'Engineer B', employeeId: 'Not provided in sample', email: 'Not provided in sample' },
  },
];

export const defaultActiveAlert = alerts[0];
