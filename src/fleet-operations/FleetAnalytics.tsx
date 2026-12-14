import { Activity, ArrowRight, ArrowUpRight, BarChart3, CircleGauge, ClipboardList, ListChecks, Search, Thermometer, TriangleAlert, X } from 'lucide-react';
import { useId, useRef, type CSSProperties } from 'react';
import { cmapssChannels } from '../data/cmapss';
import { sensorBehaviors } from '../data/engineAnalytics';
import { alertDetailsLink, assistantLink, engineDetailsLink, similarCasesLink } from '../detailRoutes';
import type { AlertEngine, Engine } from '../fleet';
import { thresholdDifference } from '../sensorEvidence';
import {
  alertCategories, alertCategory, behaviorDistribution, primaryReading, type AlertCategory, type BenchmarkUnit,
  type documentedExceedances, type fleetComparison, type investigationDistribution, type priorityQueue, type summarizeAlerts,
} from './metrics';

const categoryLabels = { thermal: 'Thermal', vibration: 'Vibration', pressure: 'Pressure', performance: 'Performance', unclassified: 'Other' } as const;
const categoryColors = { thermal: '#ef8794', pressure: '#70bbc7', vibration: '#5a9fbd', performance: '#427e9e', unclassified: '#9eb7cc' } as const;
const caseColors = { 'In progress': '#80d7d0', 'Open · assigned': '#6aa7c0', 'Pending assignment': '#efc088', Closed: '#94aec3' } as const;
const behaviorDisplay = {
  rising: { label: 'Increasing', color: '#69e4d8' },
  falling: { label: 'Decreasing', color: '#51b1db' },
  stable: { label: 'Stable', color: '#9ab8cd' },
  variable: { label: 'Variable', color: '#eac68d' },
  unavailable: { label: 'Insufficient data', color: '#b7a5ca' },
} as const;

type Queue = ReturnType<typeof priorityQueue>;

function AlertRows({ rows, expanded = false }: { rows: Queue; expanded?: boolean }) {
  return <table className="fo-alert-list">
    <thead>
      <tr><th scope="col">#</th><th scope="col">Engine</th><th scope="col">Alert</th>
        <th scope="col" className="fo-alert-measurement">Current / limit</th>
        <th scope="col" className="fo-alert-delta"><abbr title="Difference from threshold, in the same unit as the reading">Δ</abbr></th>
        <th scope="col">Severity</th><th scope="col">Action</th></tr>
    </thead>
    <tbody>{rows.map(({ item, status, assigned }, index) => {
      const reading = primaryReading(item);
      const delta = reading?.limit !== undefined && !reading.approximate
        ? thresholdDifference(reading.latest, reading.limit, reading.precision) : undefined;
      const deltaText = reading && delta !== undefined ? `${delta > 0 ? '+' : ''}${delta.toFixed(reading.precision)}` : undefined;
      const assignment = assigned ? status === 1 ? 'In progress · Assigned' : 'Assigned' : 'Unassigned';
      return <tr key={item.alert.id} data-severity={item.severity}>
        <td className="fo-alert-number">{index + 1}</td>
        <td className="fo-alert-engine">{item.id}</td>
        <th scope="row">{item.alert.title}{expanded && <small className="fo-alert-assignment">{assignment}</small>}</th>
        <td className="fo-alert-measurement">{reading ? <>
          <span className="fo-alert-values">{reading.approximate ? '≈' : ''}{reading.latest.toFixed(reading.precision)}
            {reading.limit !== undefined && <span className="fo-limit-inline"> / {reading.limit.toFixed(reading.precision)}</span>}</span>
          {' '}<span className="fo-alert-unit">{reading.unit}</span>
        </> : <span aria-label="Measurement unavailable">—</span>}</td>
        <td className="fo-alert-delta" data-exceeded={delta !== undefined && delta > 0 || undefined}
          title={deltaText && `${deltaText} ${reading?.unit}`}>
          {deltaText && reading ? <span aria-label={`${deltaText} ${reading.unit}`}>{deltaText}</span>
            : <span aria-label="Difference unavailable">—</span>}</td>
        <td><span className="fo-severity" data-severity={item.severity}>{item.severity}</span></td>
        <td><a className="fo-link" href={alertDetailsLink(item)} data-first={index === 0 || undefined}>
          Investigate <ArrowRight size={13} aria-hidden="true" />
          <span className="screen-reader-only"> {item.id} · {item.alert.title} · {assignment}</span>
        </a></td>
      </tr>;
    })}</tbody>
  </table>;
}

export function PriorityAttention({ queue, category, onFilter }: {
  queue: Queue; category?: AlertCategory; onFilter: (value?: AlertCategory) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = category ? queue.filter(({ item }) => alertCategory(item) === category) : queue;
  return <section id="alerts" className="fo-panel fo-priority" tabIndex={-1} aria-labelledby="fo-priority-title">
    <header className="fo-panel-heading">
      <h2 id="fo-priority-title"><TriangleAlert aria-hidden="true" /> Priority Alerts <span>({rows.length})</span></h2>
      <button className="fo-link" type="button" onClick={() => dialog.current?.showModal()}>View all alerts <ArrowRight size={15} aria-hidden="true" /></button>
    </header>
    {category && <button type="button" className="fo-filter" onClick={() => onFilter()}>{categoryLabels[category]} <X size={13} aria-hidden="true" /><span className="screen-reader-only"> clear filter</span></button>}
    {rows.length ? <AlertRows rows={rows.slice(0, 6)} /> : <p className="fo-empty">No {category ? 'matching' : 'active'} alerts.</p>}
    {rows.length > 6 && <p className="fo-chart-note fo-priority-note">Top 6 of {rows.length} {category ? 'matching' : 'active'} alerts</p>}
    <dialog className="fo-alert-dialog" ref={dialog} aria-labelledby="fo-all-alerts-title">
      <header className="fo-panel-heading"><h2 id="fo-all-alerts-title">All active alerts</h2>
        <button className="close-button" type="button" aria-label="Close all alerts" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
      </header>
      {queue.length ? <AlertRows rows={queue} expanded /> : <p className="fo-empty">No active alerts.</p>}
    </dialog>
  </section>;
}

export function FleetRulComparison({ comparison, current, onEngine, loading, maximum }: {
  comparison: ReturnType<typeof fleetComparison>; current: Engine['id']; onEngine: (id: string) => void; loading: boolean; maximum: number;
}) {
  const gradient = useId();
  const ticks = Array.from({ length: maximum / 25 + 1 }, (_, index) => maximum - 25 * index);
  return <section className="fo-panel fo-rul" aria-labelledby="fo-rul-title">
    <header className="fo-panel-heading"><h2 id="fo-rul-title"><BarChart3 aria-hidden="true" /> Fleet RUL Comparison</h2>
      <span>{comparison.cycle !== undefined ? `Cycle ${comparison.cycle}` : 'FD001'}</span>
    </header>
    <div className="fo-rul-chart" style={{ '--rul-step': `${2500 / maximum}%` } as CSSProperties}>
      <div className="fo-rul-axis" aria-hidden="true">{ticks.map(tick => <span key={tick}>{tick}</span>)}</div>
      <ul className="fo-rul-list" aria-label="Stored model predictions in cycles">
        {comparison.rows.map(({ id, value }) => {
          const selected = id === current;
          const lowest = comparison.lowest?.id === id;
          const bar = `${gradient}-${id}`;
          const height = value === undefined ? 0 : value / maximum * 100;
          const entry = <>
            <span className="fo-rul-engine">{id}</span>
            <span className="fo-rul-track" style={{ '--bar-height': `${height}%` } as CSSProperties}>
              {value !== undefined && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <defs><linearGradient id={bar} x2="0" y2="1">
                  <stop stopColor={lowest ? '#efc883' : selected ? '#80d7d0' : '#70bbc7'} />
                  <stop offset="1" stopColor={lowest ? '#a98752' : '#3b7085'} />
                </linearGradient></defs>
                <rect width="100" y={100 - height} height={height} fill={`url(#${bar})`} />
              </svg>}
              <strong>{value !== undefined ? value.toFixed(1) : loading ? '…' : 'N/A'}
                <span className="screen-reader-only">{value !== undefined ? ' cycles' : loading ? ' Loading' : ' Unavailable'}</span>
              </strong>
            </span>
          </>;
          return <li key={id} data-selected={selected || undefined} data-unavailable={value === undefined || undefined}>
            {value === undefined ? <div>{entry}</div> : <button type="button" aria-pressed={selected} onClick={() => onEngine(id)}>{entry}</button>}
          </li>;
        })}
      </ul>
    </div>
    <p className="fo-chart-note">FD001 test · Predicted cycles {comparison.lowest && '· Gold marks lowest'}</p>
  </section>;
}

type Segment = { name: string; count: number; color: string; onSelect?: () => void; selected?: boolean };

function Distribution({ segments, total, unit, percentages }: {
  segments: Segment[]; total: number; unit: string; percentages?: boolean;
}) {
  let offset = 0;
  return <div className="fo-distribution">
    <div className="fo-donut" aria-hidden="true">
      <svg viewBox="0 0 120 120">
        <circle className="fo-donut-track" cx="60" cy="60" r="48" />
        {segments.map(({ name, count, color }) => {
          if (!total || !count) return null;
          const portion = count / total * 100;
          const start = offset;
          offset += portion;
          const length = portion === 100 ? 100 : portion - Math.min(.85, portion * .1);
          return <circle key={name} cx="60" cy="60" r="48" pathLength="100" stroke={color}
            strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90 60 60)" />;
        })}
      </svg>
      <div><strong>{total}</strong><span>{unit}</span></div>
    </div>
    <ul className="fo-distribution-list fo-type-list" aria-label={`${total} ${unit.toLowerCase()}`}>
      {segments.map(({ name, count, color, onSelect, selected }) => {
        const content = <>
          <span className="fo-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
          <span>{name}{percentages ? ` (${count})` : ''}</span>
          <strong>{count}</strong>
          {percentages && <span className="fo-distribution-percent">{total ? Math.round(count / total * 100) : 0}%</span>}
        </>;
        return <li key={name} data-percentages={percentages || undefined}>
          {onSelect ? <button type="button" aria-pressed={selected} disabled={count === 0} onClick={onSelect}>{content}</button> : <div>{content}</div>}
        </li>;
      })}
    </ul>
  </div>;
}

export function AlertTypes({ summary, category, onFilter, connected }: {
  connected?: boolean; summary: ReturnType<typeof summarizeAlerts>; category?: AlertCategory; onFilter: (value?: AlertCategory) => void;
}) {
  const visible = alertCategories.filter(id => id === 'thermal' || id === 'vibration' ||
    (connected && (id === 'pressure' || id === 'performance')) || summary.categories[id] > 0);
  return <section className="fo-panel fo-types" aria-labelledby="fo-types-title">
    <header className="fo-panel-heading"><h2 id="fo-types-title"><BarChart3 aria-hidden="true" /> Alert Types</h2><span>Active alerts</span></header>
    <Distribution total={summary.total} unit="Alerts" percentages segments={visible.map(id => ({
      name: categoryLabels[id], count: summary.categories[id], color: categoryColors[id],
      selected: category === id, onSelect: () => onFilter(category === id ? undefined : id),
    }))} />
  </section>;
}

export function InvestigationStatus({ status }: { status: ReturnType<typeof investigationDistribution> }) {
  const keys = Object.keys(status.counts) as (keyof typeof status.counts)[];
  return <section className="fo-panel" aria-labelledby="fo-status-title">
    <header className="fo-panel-heading"><h2 id="fo-status-title"><Search aria-hidden="true" /> Investigation Status</h2></header>
    <Distribution total={status.total} unit="Cases" segments={keys.filter(key => key !== 'Open · assigned' || status.counts[key] > 0).map(key => ({
      name: key, count: status.counts[key], color: caseColors[key],
    }))} />
    <p className="fo-chart-note">Visible cases · All dates</p>
  </section>;
}

export function SensorAnomalies({ summary }: { summary: ReturnType<typeof documentedExceedances> }) {
  const maximum = Math.max(1, ...Object.values(summary.counts));
  const sensors = Object.keys(summary.counts) as (keyof typeof summary.counts)[];
  const labels = sensors.filter(sensor => sensor !== 'Other' || summary.measured.Other > 0);
  const icons = { EGT: Thermometer, Pressure: CircleGauge, Vibration: Activity, Performance: BarChart3, Other: Activity };
  return <section className="fo-panel fo-anomalies" aria-labelledby="fo-anomalies-title">
    <header className="fo-panel-heading"><h2 id="fo-anomalies-title"><Activity aria-hidden="true" /> Sensor Anomaly Summary</h2></header>
    <ul aria-label="Documented threshold exceedances for active alerts">
      {labels.map(sensor => {
        const Icon = icons[sensor];
        const measured = summary.measured[sensor] > 0;
        return <li key={sensor} data-sensor={sensor}>
          <Icon aria-hidden="true" /><span>{sensor}</span>
          <span className="fo-anomaly-track" aria-hidden="true"><span style={{ width: `${summary.counts[sensor] / maximum * 100}%` }} /></span>
          <strong>{measured ? summary.counts[sensor] : <span aria-label="No comparable observations">—</span>}</strong>
        </li>;
      })}
    </ul>
    <p className="fo-chart-note">Recorded readings above their documented limits</p>
  </section>;
}

export function NextActions({ engine, active }: { engine: Engine; active?: AlertEngine }) {
  const actions = [
    { label: active ? `Investigate ${active.alert.title}` : 'Review selected engine alerts', href: active ? alertDetailsLink(active) : undefined },
    { label: 'Review related sensor and benchmark evidence', href: engineDetailsLink(engine) },
    active ? { label: 'Compare similar investigations', href: similarCasesLink(active) }
      : { label: 'Open Decision Assistant', href: assistantLink(engine) },
  ].filter(action => action.href);
  return <section className="fo-panel fo-actions" aria-labelledby="fo-actions-title">
    <header className="fo-panel-heading"><h2 id="fo-actions-title"><ClipboardList aria-hidden="true" /> Next Actions <span>({engine.id})</span></h2></header>
    <ol>{actions.map(({ href, label }, index) => <li key={href}><a href={href}>
      <span className="fo-action-number" aria-hidden="true">{index + 1}</span><span>{label}</span><ArrowRight aria-hidden="true" />
    </a></li>)}</ol>
  </section>;
}

export function SensorBehavior({ engine, benchmark, loading, error, retry }: {
  engine: Engine; benchmark?: BenchmarkUnit; loading: boolean; error?: string; retry: () => void;
}) {
  const distribution = benchmark && behaviorDistribution(benchmark.unit, cmapssChannels.length);
  return <section className="fo-panel fo-behavior" aria-labelledby="fo-behavior-title">
    <header className="fo-panel-heading"><h2 id="fo-behavior-title"><ListChecks aria-hidden="true" /> Sensor Behavior</h2><span>{engine.id}</span></header>
    {distribution ? <div className="fo-behavior-chart">
      <Distribution total={cmapssChannels.length} unit="Sensors" segments={sensorBehaviors
        .filter(id => id !== 'unavailable' || distribution.counts[id] > 0)
        .map(id => ({ name: behaviorDisplay[id].label, color: behaviorDisplay[id].color, count: distribution.counts[id] }))} />
    </div> : <div className="fo-empty" role="status">
      <p>{loading ? 'Loading channel observations…' : 'Sensor behavior unavailable.'}</p>
      {error && <button type="button" className="fo-link" onClick={retry}>Retry FD001</button>}
    </div>}
    <footer className="fo-panel-foot">
      <span>{distribution ? `FD001 · Cycles ${distribution.first}–${distribution.last} (${distribution.sampleCount})` : 'FD001 test'}</span>
      <a className="fo-link" href={engineDetailsLink(engine)}>Explore sensors <ArrowUpRight size={14} aria-hidden="true" /></a>
    </footer>
  </section>;
}
