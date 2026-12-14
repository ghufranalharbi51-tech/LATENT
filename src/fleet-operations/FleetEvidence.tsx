import { ArrowUpRight, TrendingUp } from 'lucide-react';
import SensorTrendChart from '../SensorTrendChart';
import { analyticsCycleTicks, analyticsWindow } from '../data/engineAnalytics';
import { rulSeries } from '../data/series';
import { alertDetailsLink, engineDetailsLink } from '../detailRoutes';
import { hasAlert, type AlertEngine, type Engine } from '../fleet';
import { egtGapNote, egtValueTicks } from '../sensorEvidence';
import { behaviorWindow, flightEvidence, type BenchmarkUnit, type Reading } from './metrics';

export const readingNames = { egt: 'EGT', vibration: 'Vibration', rul: 'RUL' } as const;
export const readingIds = ['egt', 'vibration', 'rul'] as const;

export default function FleetEvidence({ engine, flightCase, reading, onReading, benchmark, loading }: {
  engine: Engine;
  flightCase?: AlertEngine;
  reading: Reading;
  onReading: (reading: Reading) => void;
  benchmark?: BenchmarkUnit;
  loading: boolean;
}) {
  const primary = hasAlert(engine) ? engine : undefined;
  const alert = flightCase ?? primary;
  const alternateCase = flightCase && flightCase.alert.id !== primary?.alert.id;
  const observed = reading !== 'rul' && flightEvidence(alert, reading);
  const isFlightEvidence = reading !== 'rul';
  const isEgt = reading === 'egt';
  const plotLimit = observed ? (engine.source ? observed.thresholdLine : observed.limit) : undefined;
  const points = observed ? observed.samples : [];
  const gap = points.length === 1 ? 'One recorded observation'
    : !engine.source && isEgt ? egtGapNote
    : points.length === 2 && points[1].step - points[0].step > 1 ? 'No intermediate samples' : 'Documented flights only';
  const referenceTicks = [620, 640, 660, 680, 700, 720];
  const readings = points.flatMap(sample => sample.value === null ? [] : [sample.value]);
  if (plotLimit !== undefined) readings.push(plotLimit);
  const useReferenceScale = isEgt && observed && observed.unit === '°C' && readings.every(value => value >= 625 && value <= 715);
  const destination = isFlightEvidence && alert ? alertDetailsLink(alert) : engineDetailsLink(engine);

  return <section className="fo-panel fo-evidence" aria-labelledby="fo-evidence-title" tabIndex={-1} id="fo-evidence">
    <header className="fo-panel-heading"><h2 id="fo-evidence-title"><TrendingUp aria-hidden="true" /> Sensor Trends <span>· {readingNames[reading]}</span></h2>
      <a className="fo-link" href={destination}>{isFlightEvidence && alert ? 'Alert Investigation' : 'Engine Analytics'} <ArrowUpRight size={15} aria-hidden="true" /></a>
    </header>
    <div className="fo-evidence-controls">
      <div className="fo-evidence-options" role="group" aria-label="Evidence type">
        {readingIds.map(id => <button key={id} type="button" aria-pressed={reading === id} onClick={() => onReading(id)}>{readingNames[id]}</button>)}
      </div>
      <small>{alternateCase ? `${flightCase.record?.sourceAlertId ?? flightCase.alert.id} · Same-engine evidence` : <>{engine.id} · {isFlightEvidence ? engine.source === 'operational' ? 'Recorded flights' : engine.source ? 'Synthetic training flights' : 'Illustrative flights' : 'FD001 test'}</>}</small>
    </div>
    <div className="fo-evidence-content" aria-live="polite" key={engine.id + reading}>
      {reading === 'rul' ? <RulEvidence benchmark={benchmark} loading={loading} />
        : observed ? <SensorTrendChart sensor={isEgt ? 'Exhaust gas temperature' : 'Engine vibration'} legend="Recorded observations"
            unit={observed.unit} axes={{ x: 'Recorded flight', y: observed.unit }} samples={observed.samples}
            stepTicks={observed.samples.map(sample => sample.step)}
            valueTicks={engine.source
              ? useReferenceScale ? referenceTicks : Array.from(new Set(readings)).sort((a, b) => a - b)
              : isEgt ? egtValueTicks : [0, observed.limit ?? 0, Math.ceil(observed.latest)]}
            formatReading={value => value.toFixed(observed.precision)} markersOnly
            flightEvidence={plotLimit === undefined ? undefined : { limit: plotLimit, gap, plotNote: gap }}
            noData={<p className="fo-empty">No comparable flight observations.</p>} />
          : <p className="fo-empty">No quantitative {readingNames[reading]} observations are available for {engine.id}.</p>}
    </div>
  </section>;
}

export function RulEvidence({ benchmark, loading }: { benchmark?: BenchmarkUnit; loading: boolean }) {
  if (loading) return <p className="fo-empty">Loading verified FD001 evidence…</p>;
  if (!benchmark) return <p className="fo-empty">FD001 prediction and reference unavailable for this engine.</p>;
  const window = analyticsWindow(benchmark.unit, behaviorWindow);
  const series = rulSeries(window, benchmark.predictions, benchmark.truth);
  const hasPrediction = series.samples.some(sample => sample.value !== null);
  const hasReference = series.reference.some(sample => sample.value !== null);
  if (!hasPrediction && !hasReference) return <p className="fo-empty">No verified prediction or reference points in this window.</p>;
  const first = window.observations[0].cycle;
  const last = window.observations[window.observations.length - 1].cycle;
  return <>
    <SensorTrendChart sensor="Remaining useful life" legend={hasPrediction ? 'Stored prediction' : 'FD001 reference'}
      samples={hasPrediction ? series.samples : series.reference}
      comparisons={hasPrediction && hasReference ? [{ label: 'FD001 reference', samples: series.reference }] : undefined}
      unit="cycles" axes={{ x: 'Operating cycle', y: 'RUL (cycles)' }} stepTicks={analyticsCycleTicks(first, last)}
      valueTicks={series.valueTicks} showArea formatReading={value => value.toFixed(1)} noData={<p className="fo-empty">No verified RUL readings.</p>} />
    {!hasPrediction && <p className="fo-gap-note">Stored model prediction unavailable.</p>}
  </>;
}
