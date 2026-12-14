import { benchmarkEvidenceForUnit } from '../shared/engine-simulation.ts';
import type { Evidence } from '../shared/decision-contract.ts';
import { verifiedWorkspaceUnit } from '../shared/workspace-benchmark.ts';
import type { WorkspaceSnapshot } from '../shared/operational-contract.ts';
import { isLifecycleTestCase } from '../shared/investigation-lifecycle.ts';
import { cmapssChannels } from '../src/data/cmapss.ts';
import type { AnalysisInput } from './provider.ts';
import { thresholdDifference } from '../src/sensorEvidence.ts';

export function workspaceDecisionContext(data: WorkspaceSnapshot, engineId: string, alertId?: string): AnalysisInput['context'] | undefined {
  const engine = data.engines.find(item => item.id === engineId);
  if (!engine) return;
  const cases = data.cases.filter(item => item.engineId === engineId && item.currentRead);
  const current = alertId ? cases.find(item => item.id === alertId)
    : cases.find(item => item.status !== 'closed') ?? cases[0];
  if (alertId && !current) return;

  const lifecycleTest = current ? isLifecycleTestCase(current.id) : false;
  const training = data.simulation === true || lifecycleTest || current?.training === true || data.provenance.kind === 'synthetic_training';
  const origin = lifecycleTest ? 'Synthetic lifecycle test case' : training ? 'Synthetic training case' : 'Authorized operational case';
  const status = current?.status === 'in_progress' ? 'in progress' : current?.status;
  const description = current ? `${origin}: ${current.title.slice(0, 180)}. Investigation status: ${status}. The assessment cannot establish root cause or repair effect.`
    : `${training ? 'Fictional training engine' : 'Authorized operational engine'}. No readable case evidence is available.`;
  const observations = [...(current?.observations ?? [])].sort((a, b) =>
    Number(a.kind === 'approximate_history') - Number(b.kind === 'approximate_history'));
  const relevant = observations.slice(0, 10);
  const unsureInspectionIds: string[] = [];
  const evidence: Evidence[] = relevant.map((item, index) => {
    const approximate = item.kind === 'approximate_history';
    const precision = Math.min(8, Math.max(String(item.value).split('.')[1]?.length ?? 0, String(item.limit).split('.')[1]?.length ?? 0));
    const deviation = item.limit === null || approximate ? undefined : thresholdDifference(item.value, item.limit, precision);
    const limit = item.limit === null ? '' : ` · ${training ? 'Example limit' : 'Recorded limit'} ${item.limit} ${item.unit}`;
    const delta = deviation === undefined ? '' : deviation === 0 ? ' · at limit'
      : ` · ${Math.abs(deviation)} ${item.unit} ${deviation > 0 ? 'above' : 'below'} limit`;
    const id = `case_observation_${index + 1}`;
    return {
      id,
      source: training || item.kind === 'approximate_history' ? 'training-record' : 'operational-record',
      label: item.sensor.slice(0, 100),
      value: `${approximate ? '≈' : ''}${item.value} ${item.unit}${item.flight !== null ? ` · Flight ${item.flight}` : ''}${limit}${delta}`.slice(0, 120),
    };
  });
  // Completion snapshots describe saved findings, even when the case was reopened.
  for (const item of [...(current?.completions ?? [])].sort((a, b) => b.number - a.number).slice(0, 2)) {
    const id = `case_inspection_${item.number}`;
    if (item.finding === 'unsure') unsureInspectionIds.push(id);
    evidence.push({
      id, source: training ? 'training-record' : 'operational-record',
      label: 'Prior inspection outcome',
      value: `Inspection ${item.number} · ${item.finding.replace(/_/g, ' ')} · ${item.verification.replace(/_/g, ' ')}`,
    });
  }
  if (current) {
    evidence.unshift({ id: 'case_alert', label: origin, source: 'illustrative', value: current.title.slice(0, 120) });
  }
  const sample = benchmarkEvidenceForUnit(verifiedWorkspaceUnit(engine));
  if (sample) {
    // Operational case support requires an actual recorded observation. Simulator
    // measurements can provide benchmark context without validating the case.
    for (const sensor of ['s_3', 's_4'] as const) {
      const channel = cmapssChannels[Number(sensor.slice(2)) - 1];
      evidence.push({ id: sensor, source: 'simulator-reading', label: `FD001 · ${channel.name}`,
        value: `${sample.readings[sensor]} ${channel.unit ?? ''}` });
    }
    evidence.push({ id: 'benchmark_rul', source: 'model-prediction', label: 'Stored FD001 GAT + GRU RUL', value: `${sample.rul.toFixed(2)} cycles` });
  }
  return { kind: training ? 'synthetic-training' : 'authorized-operational',
    description: `${description} ${sample ? 'The assigned FD001 test unit provides separate simulation evidence and cannot diagnose this case.' : 'Verified FD001 snapshot unavailable.'}`,
    evidence, unsureInspectionIds, observations: relevant.map((item, index) => ({
      id: `case_observation_${index + 1}`, sensor: item.sensor, flight: item.flight, at: item.at,
      comparable: item.limit !== null, approximate: item.kind === 'approximate_history',
    })) };
}
