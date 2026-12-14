import type { Investigation } from '../alert-investigation/model.ts';
import type { RulGroundTruth, UnitSeries } from '../data/contracts.ts';
import { analyticsWindow, sensorBehaviors, summarizeSensor, type SensorBehavior } from '../data/engineAnalytics.ts';
import type { RulHistory } from '../data/predictions.ts';
import { sensorSeries as channelSeries, type TrendSample } from '../data/series.ts';
import type { AlertEngine } from '../fleet.ts';
import { alertSensorEvidence } from '../sensorEvidence.ts';
import { alertTypes } from '../investigation-archive/records.ts';

export const alertCategories = ['thermal', 'vibration', 'pressure', 'performance', 'unclassified'] as const;
export type AlertCategory = typeof alertCategories[number];
export type Reading = 'egt' | 'vibration' | 'rul';
export type FlightSensor = Exclude<Reading, 'rul'>;
export type FlightEvidence = {
  samples: readonly TrendSample[];
  limit?: number;
  unit: string;
  precision: number;
  latest: number;
  flight?: number;
  observedAt?: string;
  approximate?: boolean;
  thresholdLine?: number;
};

export function flightEvidence(item: AlertEngine | undefined, sensor: FlightSensor): FlightEvidence | undefined {
  if (item?.record) {
    const sensorId = sensor === 'egt' ? 'EGT' : 'VIB';
    const list = item.record.observations.filter(sample => sample.sensor === sensorId).slice().sort((a, b) =>
      (a.flight ?? 0) - (b.flight ?? 0) || Date.parse(a.at ?? item.record!.createdAt) - Date.parse(b.at ?? item.record!.createdAt));
    const latest = list[list.length - 1];
    if (!latest) return;
    const flights = list.filter(sample => sample.flight !== null && sample.unit === latest.unit);
    const counts = new Map<number, number>();
    for (const sample of flights) counts.set(sample.flight!, (counts.get(sample.flight!) ?? 0) + 1);
    return {
      samples: flights.filter(sample => counts.get(sample.flight!) === 1).map(sample => ({
        step: sample.flight!, value: sample.value, approximate: sample.kind === 'approximate_history',
      })),
      unit: latest.unit, latest: latest.value, limit: latest.limit ?? undefined,
      precision: Math.max(...[latest.value, latest.limit ?? 0].map(value => String(value).split('.')[1]?.length ?? 0)),
      flight: latest.flight ?? undefined, observedAt: latest.at ?? undefined,
      approximate: latest.kind === 'approximate_history',
      thresholdLine: flights.every(sample => sample.limit === latest.limit) ? latest.limit ?? undefined : undefined,
    };
  }
  const evidence = item && alertSensorEvidence(item.alert.id);
  const reading = evidence?.readings.find(reading => reading.id === sensor);
  if (!item || item.alert.flight === null || !reading || !evidence) return;
  return {
    samples: sensor === 'egt' ? evidence.history.observations : [{ step: item.alert.flight, value: reading.observed }],
    limit: reading.limit, unit: reading.unit, precision: reading.precision, latest: reading.observed,
  };
}

/** Select one authorized case for a flight series. Never join samples across cases. */
export function flightEvidenceCase(primary: AlertEngine | undefined, candidates: readonly AlertEngine[], engineId: string, sensor: FlightSensor) {
  if (flightEvidence(primary, sensor)?.samples.length) return primary;
  return candidates.filter(item => item.id === engineId && item.record?.currentRead && flightEvidence(item, sensor)?.samples.length)
    .sort((a, b) => Date.parse(b.record!.createdAt) - Date.parse(a.record!.createdAt) || a.alert.id.localeCompare(b.alert.id))[0]
    ?? primary;
}

type Assignments = Readonly<Partial<Record<string, Pick<Investigation, 'status' | 'leadId'>>>>;
const priorities = { high: 0, medium: 1, low: 2 } as const;

export function priorityQueue(items: readonly AlertEngine[], assignments: Assignments) {
  return items.map(item => {
    const assignment = assignments[item.alert.id];
    const assigned = item.record ? item.record.team.some(member => member.role === 'lead') : Boolean(assignment?.leadId);
    return { item, assigned, status: item.record ? item.record.status === 'in_progress' ? 1 : 0 : assignment?.status };
  }).sort((a, b) =>
    priorities[a.item.severity] - priorities[b.item.severity] ||
    Number(a.assigned) - Number(b.assigned) ||
    Date.parse(b.item.alert.createdAt ?? b.item.alert.date + ' UTC') - Date.parse(a.item.alert.createdAt ?? a.item.alert.date + ' UTC') ||
    a.item.alert.id.localeCompare(b.item.alert.id));
}

export function categorizeAlert(type: string | undefined): AlertCategory {
  if (type === 'egt') return 'thermal';
  if (type === 'vibration' || type === 'pressure' || type === 'performance' || type === 'thermal') return type;
  return 'unclassified';
}

export function alertCategory(item: AlertEngine) {
  return categorizeAlert(item.record?.category ?? alertTypes[item.alert.id]);
}

export function primaryReading(item: AlertEngine): FlightEvidence | undefined {
  const category = alertCategory(item);
  if (category === 'thermal') return flightEvidence(item, 'egt');
  if (category === 'vibration') return flightEvidence(item, 'vibration');
  const sensor = category === 'pressure' ? 'PRESSURE_INDEX' : category === 'performance' ? 'PERFORMANCE_INDEX' : undefined;
  if (!sensor) return;
  const observations = item.record?.observations.filter(sample => sample.sensor === sensor).sort((a, b) =>
    (a.flight ?? 0) - (b.flight ?? 0) || (a.at ?? '').localeCompare(b.at ?? ''));
  const latest = observations?.[observations.length - 1];
  if (!latest) return;
  return {
    samples: [], latest: latest.value, unit: latest.unit, limit: latest.limit ?? undefined,
    precision: Math.max(...[latest.value, latest.limit ?? 0].map(value => String(value).split('.')[1]?.length ?? 0)),
    approximate: latest.kind === 'approximate_history', flight: latest.flight ?? undefined, observedAt: latest.at ?? undefined,
  };
}

const anomalySensors = { EGT: 'EGT', PRESSURE_INDEX: 'Pressure', VIB: 'Vibration', PERFORMANCE_INDEX: 'Performance' } as const;
type AnomalyName = (typeof anomalySensors)[keyof typeof anomalySensors] | 'Other';

export function documentedExceedances(alerts: readonly AlertEngine[]) {
  const measurements = new Map<string, { sensor: AnomalyName; exceeded: boolean }>();
  for (const item of alerts) {
    if (item.record) {
      for (const sample of item.record.observations) {
        if (sample.kind === 'approximate_history' || sample.limit === null) continue;
        measurements.set(`${item.alert.id}/${sample.id}`, {
          sensor: Object.prototype.hasOwnProperty.call(anomalySensors, sample.sensor)
            ? anomalySensors[sample.sensor as keyof typeof anomalySensors] : 'Other',
          exceeded: sample.value > sample.limit,
        });
      }
      continue;
    }
    for (const sensor of ['egt', 'vibration'] as const) {
      const evidence = flightEvidence(item, sensor);
      if (!evidence || evidence.limit === undefined) continue;
      for (const { step, value, approximate } of evidence.samples) {
        if (value == null || approximate) continue;
        measurements.set(`${item.id}/${sensor}/${step}`, {
          sensor: sensor === 'egt' ? 'EGT' : 'Vibration', exceeded: value > evidence.limit,
        });
      }
    }
  }
  const counts = { EGT: 0, Pressure: 0, Vibration: 0, Performance: 0, Other: 0 };
  const measured = { ...counts };
  let total = 0;
  for (const { sensor, exceeded } of measurements.values()) {
    measured[sensor]++;
    if (!exceeded) continue;
    counts[sensor]++;
    total++;
  }
  return { counts, measured, total, measurements: measurements.size };
}

export function summarizeAlerts(items: readonly AlertEngine[], primaryTypes: Readonly<Partial<Record<string, string>>>) {
  const alerts = [...new Map(items.map(item => [item.alert.id, item])).values()];
  const categories = { thermal: 0, vibration: 0, pressure: 0, performance: 0, unclassified: 0 };
  for (const item of alerts) categories[categorizeAlert(item.record?.category ?? primaryTypes[item.alert.id])]++;
  const evidence = documentedExceedances(alerts);
  return {
    highPriority: alerts.filter(item => item.severity === 'high').length,
    affectedEngines: new Set(alerts.map(item => item.id)).size,
    exceedances: evidence.measurements > 0 || alerts.length === 0 ? evidence.total : undefined,
    categories,
    total: alerts.length,
  };
}

export function investigationDistribution(items: readonly AlertEngine[], assignments: Assignments) {
  const counts = { 'In progress': 0, 'Open · assigned': 0, 'Pending assignment': 0, Closed: 0 };
  const visible = new Map(items.filter(item => !item.record || item.record.currentRead).map(item => [item.alert.id, item]));
  for (const item of visible.values()) {
    const assignment = assignments[item.alert.id];
    const status = item.record?.status ?? (assignment?.status === 2 ? 'closed' : assignment?.status === 1 ? 'in_progress' : 'open');
    if (status === 'closed') counts.Closed++;
    else if (status === 'in_progress') counts['In progress']++;
    else {
      const assigned = item.record ? item.record.team.some(member => member.role === 'lead') : Boolean(assignment?.leadId);
      counts[assigned ? 'Open · assigned' : 'Pending assignment']++;
    }
  }
  return { total: visible.size, counts };
}

export type BenchmarkUnit = {
  unit: UnitSeries;
  truth?: RulGroundTruth;
  predictions?: RulHistory;
};

export type FleetBenchmark = Readonly<Partial<Record<string, BenchmarkUnit>>>;

export const behaviorWindow = 20;

export function behaviorDistribution(unit: UnitSeries, channelCount: number) {
  const window = analyticsWindow(unit, behaviorWindow);
  const counts = Object.fromEntries(sensorBehaviors.map(category => [category, 0])) as Record<SensorBehavior, number>;
  for (let index = 0; index < channelCount; index++) {
    counts[summarizeSensor(channelSeries(window, index).samples).behavior]++;
  }
  return { counts, sampleCount: window.observations.length, first: window.observations[0]?.cycle, last: window.observations[window.observations.length - 1]?.cycle };
}

export function estimateAt(benchmark: BenchmarkUnit | undefined, cycle: number | undefined) {
  if (!benchmark || cycle === undefined || benchmark.predictions?.input.unitId !== benchmark.unit.unitId) return;
  if (!benchmark.unit.observations.some(observation => observation.cycle === cycle)) return;
  return benchmark.predictions.values[cycle - benchmark.predictions.firstCycle];
}

export function fleetComparison(engineIds: readonly string[], benchmark: FleetBenchmark, mappedIds: readonly string[]) {
  const cycleSets = mappedIds.map(id => new Set(benchmark[id]?.unit.observations.map(observation => observation.cycle)));
  const first = cycleSets[0];
  let cycle: number | undefined;
  if (first) {
    for (const candidate of first) {
      if ((cycle === undefined || candidate > cycle) && cycleSets.every(cycles => cycles.has(candidate))) cycle = candidate;
    }
  }
  const rows = engineIds.map(id => ({ id, value: mappedIds.includes(id) ? estimateAt(benchmark[id], cycle) : undefined }));
  const lowest = rows.reduce<{ id: string; value: number } | undefined>((current, row) =>
    row.value !== undefined && (!current || row.value < current.value) ? { id: row.id, value: row.value } : current, undefined);
  return { rows, cycle, lowest };
}
