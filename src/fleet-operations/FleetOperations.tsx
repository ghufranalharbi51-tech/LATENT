import { Activity, ArrowUpRight, Database, Fan, Plane, Thermometer, TrendingUp } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { isLifecycleTestCase } from '../../shared/investigation-lifecycle';
import { unresolvedHighPriority } from '../../shared/unified-simulation';
import { engineSimulationUnits } from '../../shared/engine-simulation';
import EngineWireframe from './EngineWireframe';
import FleetAircraft from './FleetAircraft';
import { alertDetailsLink } from '../detailRoutes';
import { engineUnit, hasAlert, type AlertEngine, type Engine } from '../fleet';
import { alertTypes, type ReviewInvestigations } from '../investigation-archive/records';
import { thresholdDifference } from '../sensorEvidence';
import { AlertTypes, FleetRulComparison, InvestigationStatus, NextActions, PriorityAttention, SensorAnomalies, SensorBehavior } from './FleetAnalytics';
import FleetEvidence, { readingNames, RulEvidence } from './FleetEvidence';
import {
  alertCategory, documentedExceedances, estimateAt, fleetComparison, flightEvidence, flightEvidenceCase, investigationDistribution, primaryReading,
  priorityQueue, summarizeAlerts, type AlertCategory, type BenchmarkUnit, type Reading,
} from './metrics';
import { useFleetBenchmark } from './useFleetBenchmark';
import '../dashboard/intelligence.css';
import './fleet-operations.css';

const mappedEngines = Object.keys(engineSimulationUnits);

type Props = {
  engines: readonly Engine[];
  engine: Engine;
  activeAlerts: readonly AlertEngine[];
  caseAlerts: readonly AlertEngine[];
  investigations: ReviewInvestigations;
  onSelectEngine: (engine: Engine) => void;
  source?: Engine['source'];
};

type Indicator = { label: string; value: string | number; detail: string; fraction: number; tone?: 'high' | 'amber' | 'teal'; unavailable?: boolean };

function FleetIndicators({ indicators }: { indicators: Indicator[] }) {
  return <dl className="fo-indicators" aria-label="Fleet engineering indicators">
    {indicators.map(({ label, value, detail, fraction, tone, unavailable }) => (
      <div key={label} className="fo-panel fo-kpi" data-tone={tone}>
        <dt>{label}</dt>
        <dd>
          <div className="fo-kpi-face">
            <svg className="fo-kpi-gauge" viewBox="0 0 110 86" preserveAspectRatio="none" aria-hidden="true">
              <path className="fo-gauge-track" d="M15 77A46 46 0 1 1 95 77" pathLength="100" />
              {fraction > 0 && <path className="fo-gauge-value" d="M15 77A46 46 0 1 1 95 77" pathLength="100"
                strokeDasharray={`${Math.min(1, fraction) * 100} 100`} />}
            </svg>
            <strong data-unavailable={unavailable || undefined}>{value}</strong>
          </div>
          <small>{detail}</small>
        </dd>
      </div>
    ))}
  </dl>;
}

export default function FleetOperations({ engines, engine, activeAlerts, caseAlerts, investigations, onSelectEngine, source }: Props) {
  const [reading, setReading] = useState<Reading>('egt');
  const [category, setCategory] = useState<AlertCategory>();
  const [view, setView] = useState<'engine' | 'aircraft'>('engine');
  const engineView = useRef<HTMLButtonElement>(null);
  const mappings = useMemo(() => source ? Object.fromEntries(engines.flatMap(item => {
    const unit = engineUnit(item);
    return unit === undefined ? [] : [[item.id, unit]];
  })) : engineSimulationUnits, [source, engines]);
  const benchmark = useFleetBenchmark(mappings);
  const selected = benchmark.units[engine.id];
  const comparison = useMemo(() => fleetComparison(engines.map(item => item.id), benchmark.units, source ? Object.keys(mappings) : mappedEngines), [engines, benchmark.units, source, mappings]);
  const reports = summarizeAlerts(activeAlerts, alertTypes);
  const anomalies = documentedExceedances(activeAlerts);
  const status = investigationDistribution(caseAlerts, investigations);
  const queue = priorityQueue(activeAlerts, investigations);
  const active = queue.find(({ item }) => item.id === engine.id)?.item;
  const primary = active ?? (hasAlert(engine) ? engine : undefined);
  const flightCase = reading === 'rul' ? undefined : flightEvidenceCase(primary, caseAlerts, engine.id, reading);
  const unassigned = queue.filter(({ assigned }) => !assigned);
  const coverage = comparison.rows.filter(row => row.value !== undefined).length;
  const maximumRul = Math.max(25, Math.ceil((Math.max(0, ...comparison.rows.map(row => row.value ?? 0)) + 5) / 25) * 25);
  const indicators: Indicator[] = [
    { label: 'High Priority Alerts', value: reports.highPriority, detail: `of ${reports.total} requiring attention`,
      fraction: reports.total ? reports.highPriority / reports.total : 0, tone: 'high' },
    { label: 'Affected Engines', value: `${reports.affectedEngines}/${engines.length}`, detail: `${Math.round(reports.affectedEngines * 100 / engines.length)}% of fleet`,
      fraction: reports.affectedEngines / engines.length },
    { label: 'Lowest Predicted RUL', value: comparison.lowest?.value.toFixed(1) ?? (benchmark.loading ? '…' : 'N/A'),
      detail: comparison.lowest ? `${comparison.lowest.id} · cycles` : benchmark.loading ? 'Loading' : 'Unavailable',
      fraction: (comparison.lowest?.value ?? 0) / maximumRul, unavailable: comparison.lowest === undefined },
    { label: 'Unassigned Investigations', value: unassigned.length, detail: `${unassigned.filter(({ item }) => item.severity === 'high').length} high priority`,
      fraction: reports.total ? unassigned.length / reports.total : 0, tone: 'amber' },
    { label: 'FD001 RUL Coverage', value: benchmark.loading ? '…' : `${coverage}/${engines.length}`,
      detail: 'With estimates', fraction: coverage / engines.length, tone: 'teal' },
  ];

  function chooseEngine(id: string) {
    const selectedEngine = engines.find(item => item.id === id);
    if (selectedEngine) onSelectEngine(selectedEngine);
  }

  function chooseMonitorReading(id: Reading) {
    setReading(id);
    const evidence = document.getElementById('fo-evidence');
    evidence?.focus({ preventScroll: true });
    evidence?.scrollIntoView({ block: 'nearest' });
  }

  return <div className="fo-dashboard">
    <div className="fo-top">
      <section className="fo-panel fo-engine-controls" aria-label="Engine monitor controls">
        <label><span>Engine</span>
          <select value={engine.id} aria-label="Selected engine" onChange={event => chooseEngine(event.target.value)}>
            {engines.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
          </select>
        </label>
        <div className="fo-view-picker" role="group" aria-label="Fleet visualization">
          <button ref={engineView} type="button" aria-pressed={view === 'engine'} onClick={() => setView('engine')}>
            <Fan aria-hidden="true" /> Engine View
          </button>
          <button type="button" aria-pressed={view === 'aircraft'} onClick={() => setView('aircraft')}>
            <Plane aria-hidden="true" /> Aircraft View
          </button>
        </div>
      </section>
      <FleetIndicators indicators={indicators} />
    </div>
    <div className="fo-upper">
      <EngineMonitor engine={engine} engines={engines} active={active} view={view} onEngine={id => {
        chooseEngine(id);
        setView('engine');
        engineView.current?.focus();
      }} benchmark={selected} loading={benchmark.loading} reading={reading} onReading={chooseMonitorReading} />
      <PriorityAttention queue={queue} category={category} onFilter={setCategory} />
    </div>
    <div className="fo-lower">
      <FleetEvidence engine={active ?? engine} flightCase={flightCase} reading={reading} onReading={setReading} benchmark={selected} loading={benchmark.loading} />
      <AlertTypes connected={Boolean(source)} summary={reports} category={category} onFilter={setCategory} />
      <FleetRulComparison comparison={comparison} current={engine.id} onEngine={chooseEngine} loading={benchmark.loading} maximum={maximumRul} />
      <InvestigationStatus status={status} />
    </div>
    <div className="fo-support">
      <section className="fo-panel fo-benchmark" aria-labelledby="fo-benchmark-title">
        <header className="fo-panel-heading">
          <h2 id="fo-benchmark-title"><TrendingUp aria-hidden="true" /> FD001 RUL Trend</h2><span>{engine.id} · Benchmark</span>
        </header>
        <RulEvidence benchmark={selected} loading={benchmark.loading} />
      </section>
      <SensorAnomalies summary={anomalies} />
      <NextActions engine={engine} active={active} />
    </div>
    <footer className="fo-provenance">
      <span>{reports.exceedances ?? 'Unavailable'} documented exceedances <span className="fo-source-divider">·</span> {source === 'synthetic_training'
        ? 'Synthetic training observations' : source === 'operational' ? 'Authorized case records' : 'Illustrative case observations'} · NASA FD001 benchmark estimates</span>
      <details><summary>Data sources and sensor behavior</summary>
        <p>{source === 'synthetic_training' ? 'Synthetic training cases' : source === 'operational' ? 'Authorized case records' : 'Illustrative cases'}
          {activeAlerts.some(item => isLifecycleTestCase(item.alert.id)) && ' · Includes synthetic lifecycle tests'} · Separate NASA FD001 benchmark predictions</p>
        <SensorBehavior engine={engine} benchmark={selected} loading={benchmark.loading} error={benchmark.error} retry={benchmark.retry} />
      </details>
    </footer>
  </div>;
}

function EngineMonitor({ engine, engines, active, view, benchmark, loading, reading, onReading, onEngine }: {
  engine: Engine; engines: readonly Engine[]; active?: AlertEngine; view: 'engine' | 'aircraft'; benchmark?: BenchmarkUnit; loading: boolean;
  reading: Reading; onReading: (reading: Reading) => void; onEngine: (id: string) => void;
}) {
  const alert = active ?? (hasAlert(engine) ? engine : undefined);
  const egt = flightEvidence(alert, 'egt');
  const vibration = flightEvidence(alert, 'vibration');
  const observation = benchmark?.unit.observations[benchmark.unit.observations.length - 1];
  const latestRul = estimateAt(benchmark, observation?.cycle);
  const category = alert && alertCategory(alert);
  const relevant = alert && primaryReading(alert);
  const delta = relevant && relevant.limit !== undefined && !relevant.approximate
    ? thresholdDifference(relevant.latest, relevant.limit, relevant.precision) : undefined;
  const format = (value: number) => `${value.toFixed(relevant?.precision ?? 0)} ${relevant?.unit ?? ''}`;
  const region = active && delta !== undefined && delta > 0
    ? category === 'thermal' ? 'exhaust' : category === 'vibration' ? 'whole-engine' : undefined : undefined;
  const limitLabel = alert?.source === 'operational' ? 'Recorded limit' : 'Example limit';
  const secondarySensor = category === 'vibration' || (category !== 'thermal' && egt) ? 'egt' : 'vibration';
  const secondary = secondarySensor === 'egt' ? egt : vibration;
  const SecondaryIcon = secondarySensor === 'egt' ? Thermometer : Activity;

  return <section className="fo-panel fo-monitor" aria-labelledby="fo-monitor-title">
    <header className="fo-panel-heading">
      <h2 id="fo-monitor-title"><Fan aria-hidden="true" /> Engine Condition Monitor <span className="fo-monitor-engine">{engine.id}</span></h2>
      <span className="fo-source-pill">{engine.source === 'operational' && !engine.simulation ? 'Recorded evidence' : 'Simulation evidence'}</span>
    </header>

    <div className="fo-engine-stage" data-view={view} data-alert={alert?.alert.id} data-sensor={reading}>
      <div className="fo-stage-art" key={view}>
        {view === 'engine' ? <EngineWireframe
          alertHref={alert && alertDetailsLink(alert)} region={region} severity={active?.severity} />
          : <FleetAircraft engine={engine} engines={engines} onEngine={onEngine} />}
      </div>
      <div className="fo-monitor-side">
        {alert ? <a className="fo-condition" data-severity={active?.severity} href={alertDetailsLink(alert)}>
          <span className="fo-condition-priority"><span className="fo-severity" data-severity={active?.severity}>
            {alert.record && unresolvedHighPriority(alert.record) && alert.simulation
              ? 'High priority · follow-up required' : active ? `${active.severity} priority` : 'Investigation closed'}
          </span><ArrowUpRight size={16} aria-hidden="true" /></span>
          <strong>{alert.alert.title}</strong>
          {relevant ? <>
            <span className="fo-condition-reading">{relevant.approximate && '≈'}{format(relevant.latest)}
              {delta !== undefined && <small>{delta > 0 ? '+' : ''}{format(delta)}</small>}</span>
            <span>{relevant.limit !== undefined ? `${limitLabel} ${format(relevant.limit)}` : 'Limit unavailable'}</span>
          </> : <span>No relevant reading recorded</span>}
          <span className="fo-condition-context">
            <span>{alert.record?.completions.some(entry => entry.number === alert.record?.currentInspection && entry.rootCause)
              ? 'Root cause documented' : 'Root cause unconfirmed'}</span>
            {view === 'engine' && region && <small>{region === 'exhaust' ? 'Exhaust gas path' : 'Whole-engine vibration'} · illustrative region</small>}
          </span>
        </a> : <p className="fo-condition">No active alert for {engine.id}</p>}
        <div className="fo-readings" role="group" aria-label="Analyze engine readings">
          <button type="button" aria-controls="fo-evidence" aria-pressed={reading === secondarySensor} data-reading={secondarySensor}
            onClick={() => onReading(secondarySensor)}>
            <SecondaryIcon aria-hidden="true" />
            <span><span>{readingNames[secondarySensor]}</span>
              <strong data-unavailable={!secondary || undefined}>{secondary
                ? `${secondary.approximate ? '≈' : ''}${secondary.latest.toFixed(secondary.precision)} ${secondary.unit}` : 'Unavailable'}</strong>
              {secondary?.limit !== undefined && <small>{limitLabel} {secondary.limit.toFixed(secondary.precision)} {secondary.unit}</small>}
            </span>
          </button>
          <button type="button" aria-controls="fo-evidence" aria-pressed={reading === 'rul'} data-reading="rul" onClick={() => onReading('rul')}>
            <Database aria-hidden="true" />
            <span><span>Predicted RUL</span><span className="fo-rul-reading"><strong data-unavailable={latestRul === undefined || undefined}>
              {latestRul !== undefined ? latestRul.toFixed(1) : loading ? '…' : 'Unavailable'}</strong>{latestRul !== undefined && ' cycles'}</span>
              <small>{latestRul !== undefined ? `FD001 · Cycle ${observation?.cycle}` : 'FD001 test'}</small></span>
          </button>
        </div>
      </div>
    </div>
  </section>;
}
