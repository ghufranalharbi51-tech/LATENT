import type { RulGroundTruth, UnitSeries } from './contracts';
import type { RulHistory } from './predictions';

export type TrendSample = { step: number; value: number | null; approximate?: boolean };
type TrendReading = TrendSample & { value: number };

export function trendSegments(samples: readonly TrendSample[]) {
  const segments: TrendReading[][] = [];
  let last: number | undefined;
  const readings = samples.filter((sample): sample is TrendReading =>
    Number.isFinite(sample.step) && sample.value !== null && Number.isFinite(sample.value));
  for (const reading of readings.sort((a, b) => a.step - b.step)) {
    if (last === undefined || reading.step !== last + 1) segments.push([]);
    segments[segments.length - 1].push(reading);
    last = reading.step;
  }
  return segments;
}

function cycleTicks(samples: readonly TrendSample[]) {
  const start = samples[0]?.step;
  const end = samples[samples.length - 1]?.step;
  return start === undefined || end === undefined
    ? []
    : [...new Set([start, Math.round((start + end) / 2), end])];
}

export function sensorSeries(unit: UnitSeries, channelIndex: number) {
  const samples = unit.observations.map(({ cycle, readings }) => ({ step: cycle, value: readings[channelIndex] ?? null }));
  const values = samples.flatMap(({ value }) => value === null ? [] : [value]);
  const valueTicks = values.length ? [...new Set([Math.max(...values), Math.min(...values)])] : [];
  return { samples, stepTicks: cycleTicks(samples), valueTicks };
}

export function compareSensorCycles(unit: UnitSeries, channelIndex: number, earlier: number, later: number) {
  if (earlier >= later) return;
  const baseline = unit.observations.find(({ cycle }) => cycle === earlier)?.readings[channelIndex];
  const selected = unit.observations.find(({ cycle }) => cycle === later)?.readings[channelIndex];
  if (baseline == null || selected == null) return;
  return { baseline, selected, change: selected - baseline };
}

/** Calculate benchmark reference RUL from its terminal label and the cycle difference. */
export function remainingAtCycle(label: RulGroundTruth, cycle: number) {
  if (!Number.isSafeInteger(cycle) || cycle < 1 || cycle > label.atCycle) return undefined;
  return label.remainingCycles + label.atCycle - cycle;
}

export function rulSeries(unit: UnitSeries, history?: RulHistory, truth?: RulGroundTruth) {
  const samples = unit.observations.map(({ cycle }) => ({
    step: cycle,
    value: history?.input.unitId === unit.unitId ? history.values[cycle - history.firstCycle] ?? null : null,
  }));
  const reference = truth?.unitId === unit.unitId
    ? unit.observations.map(({ cycle }) => ({ step: cycle, value: remainingAtCycle(truth, cycle) ?? null }))
    : [];
  const maximum = Math.max(0, ...samples.map(({ value }) => value ?? 0), ...reference.map(({ value }) => value ?? 0));
  return { samples, reference, stepTicks: cycleTicks(samples), valueTicks: [...new Set([maximum, Math.round(maximum / 2), 0])] };
}
