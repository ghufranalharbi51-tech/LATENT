import type { Engine } from '../fleet';
import { observationSensor } from '../workspaceData.ts';

export function exampleProposal(engine: Engine) {
  const readings = engine.record?.observations.filter(item => item.kind !== 'approximate_history') ?? [];
  if (engine.id === 'ENG-001' && engine.source === 'synthetic_training' && readings.some(temperature =>
    temperature.sensor === 'EGT' && temperature.limit !== null && temperature.flight !== null &&
    readings.some(item => item.sensor === 'VIB' && item.flight === temperature.flight))) {
    return 'Compare the recorded exhaust gas temperature with its documented example limit, and assess what the same-flight vibration entry adds to the review.';
  }
  const comparison = readings.find(item => item.limit !== null);
  if (comparison) return `Compare the recorded ${observationSensor(comparison).toLowerCase()} with its documented limit and review what the reading can establish.`;
  if (readings.length) return `Review the recorded ${observationSensor(readings[0]).toLowerCase()} and identify what additional evidence is needed to interpret it.`;
  return 'Review the available case records and identify what evidence is needed to investigate the reported symptoms.';
}
