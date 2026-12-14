import type { SensorTrendSample } from './SensorTrendChart';

export const illustrativeLatestEgt = { step: 120, value: 708 };
export const illustrativeEgtSamples = [
  { step: 115, value: 640, approximate: true },
  illustrativeLatestEgt,
] satisfies readonly SensorTrendSample[];

export const egtUpperLimit = 680;
export const egtStepTicks = [115, 120] as const;
export const egtValueTicks = [720, 680, 640] as const;
export const egtGapNote = 'Flights 116–119: samples unavailable';
export const illustrativeVibration = { value: 4.8, upperLimit: 4 };

export function alertSensorEvidence(alertId: string) {
  if (alertId !== 'ALT-001') return;
  return {
    readings: [
      { id: 'egt', name: 'Exhaust gas temperature', observed: illustrativeLatestEgt.value, limit: egtUpperLimit, unit: '°C', precision: 0 },
      { id: 'vibration', name: 'Engine vibration', observed: illustrativeVibration.value, limit: illustrativeVibration.upperLimit, unit: 'mm/s', precision: 1 },
    ],
    history: {
      observations: illustrativeEgtSamples, threshold: egtUpperLimit, stepTicks: egtStepTicks,
      valueTicks: egtValueTicks, gap: egtGapNote,
    },
  } as const;
}

export function thresholdDifference(observed: number, limit: number, precision: number) {
  return Number((observed - limit).toFixed(precision));
}
