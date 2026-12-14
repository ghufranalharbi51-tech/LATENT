import type { UnitSeries } from './contracts.ts';
import type { TrendSample } from './series.ts';

export const sensorBehaviors = ['rising', 'falling', 'stable', 'variable', 'unavailable'] as const;
export type SensorBehavior = (typeof sensorBehaviors)[number];

function observed(samples: readonly TrendSample[]) {
  return samples.flatMap(({ step, value }) => value == null ? [] : [{ step, value }]);
}

function rankCorrelation(values: number[]) {
  const sorted = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  for (let first = 0; first < sorted.length;) {
    let next = first + 1;
    while (next < sorted.length && sorted[next].value === sorted[first].value) next++;
    const average = (first + next - 1) / 2;
    for (let i = first; i < next; i++) ranks[sorted[i].index] = average;
    first = next;
  }
  const center = (values.length - 1) / 2;
  let covariance = 0;
  let timeVariance = 0;
  let valueVariance = 0;
  for (const [index, rank] of ranks.entries()) {
    covariance += (index - center) * (rank - center);
    timeVariance += (index - center) ** 2;
    valueVariance += (rank - center) ** 2;
  }
  return covariance / Math.sqrt(timeVariance * valueVariance);
}

export function summarizeSensor(samples: readonly TrendSample[]) {
  const readings = observed(samples).sort((a, b) => a.step - b.step);
  const first = readings[0];
  const last = readings[readings.length - 1];
  if (!first || !last) return { behavior: 'unavailable' as SensorBehavior };

  const values = readings.map(({ value }) => value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const change = readings.length >= 2 ? last.value - first.value : undefined;
  const coefficient = readings.length >= 5 && min !== max ? rankCorrelation(values) : 0;
  const behavior: SensorBehavior = readings.length < 2 ? 'unavailable'
    : min === max ? 'stable'
    : coefficient >= 0.6 ? 'rising'
    : coefficient <= -0.6 ? 'falling' : 'variable';
  return { behavior, min, max, change, firstCycle: first.step, lastCycle: last.step };
}

export function normalizeSensor(samples: readonly TrendSample[]): TrendSample[] {
  const readings = observed(samples);
  if (!readings.length) return [...samples];
  const min = Math.min(...readings.map(({ value }) => value));
  const max = Math.max(...readings.map(({ value }) => value));
  return samples.map(sample => ({ ...sample,
    value: sample.value == null ? null : max === min ? 0 : (sample.value - min) / (max - min),
  }));
}

export function analyticsWindow(unit: UnitSeries, count: number): UnitSeries {
  return count > 0 ? { ...unit, observations: unit.observations.slice(-count) } : unit;
}

export function analyticsCycleTicks(first: number, last: number) {
  if (last <= first) return [first];
  const targetInterval = (last - first) / 6;
  const magnitude = 10 ** Math.floor(Math.log10(targetInterval));
  const multiple = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= targetInterval) ?? 10;
  const interval = Math.max(1, Math.ceil(multiple * magnitude));
  const ticks = [first];
  for (let step = Math.ceil(first / interval) * interval; step < last; step += interval) {
    if (step - ticks[ticks.length - 1] >= interval / 2 && last - step >= interval / 2) ticks.push(step);
  }
  ticks.push(last);
  return ticks;
}
