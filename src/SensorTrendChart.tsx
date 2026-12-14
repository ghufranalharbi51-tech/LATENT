import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { trendSegments, type TrendSample } from './data/series';
import './trend-chart.css';

export type SensorTrendSample = TrendSample;
type ComparisonSeries = { label: string; samples: readonly SensorTrendSample[] };

type SensorTrendChartProps = {
  sensor: string;
  legend: string;
  unit: string | null;
  samples: readonly SensorTrendSample[];
  stepTicks: readonly number[];
  valueTicks: readonly number[];
  axes: { x: string; y: string };
  reference?: { label: string; samples: readonly SensorTrendSample[] };
  comparisons?: readonly ComparisonSeries[];
  markersOnly?: boolean;
  showArea?: boolean;
  selectedCycle?: number;
  earlierCycle?: number;
  onSelectCycle?: (cycle: number) => void;
  formatReading?: (value: number) => string;
  flightEvidence?: { limit: number; gap: string; plotNote?: string };
  noData: ReactNode;
};

type Reading = SensorTrendSample & { value: number };

const tickFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 4 });

function percentScale(values: readonly number[]) {
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  return (value: number) => span === 0 ? 50 : 100 * (value - min) / span;
}

function majorTicks(values: readonly number[]) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const target = (max - min) / 4;
  if (!Number.isFinite(target) || target <= 0) return [...new Set([min, max])];

  const magnitude = 10 ** Math.floor(Math.log10(target));
  if (magnitude < 0.0001) return [...new Set(values)];
  const multiple = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= target) ?? 10;
  const interval = multiple * magnitude;
  const first = Math.floor(min / interval);
  const last = Math.ceil(max / interval);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return [...new Set(values)];
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * interval);
}

export default function SensorTrendChart({
  sensor, legend, unit, samples, stepTicks, valueTicks, axes, reference, comparisons = [], markersOnly, showArea,
  selectedCycle, earlierCycle, onSelectCycle, formatReading = String, flightEvidence, noData,
}: SensorTrendChartProps) {
  const helpId = useId();
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const [tabStep, setTabStep] = useState<number>();
  const [focusedStep, setFocusedStep] = useState<number>();
  const [hoveredStep, setHoveredStep] = useState<number>();
  const segments = trendSegments(samples);
  const readings = segments.flat();

  if (readings.length === 0) return noData;

  const referenceSegments = trendSegments(reference?.samples ?? []);
  const comparisonLines = comparisons.map(series => ({ ...series, segments: trendSegments(series.samples) }));
  const plotted = [...readings, ...referenceSegments.flat(), ...comparisonLines.flatMap(({ segments }) => segments.flat())];
  const x = percentScale([...stepTicks, ...plotted.map(({ step }) => step)]);
  const values = [...valueTicks, ...plotted.map(({ value }) => value), ...(flightEvidence ? [flightEvidence.limit] : [])];
  const ticks = flightEvidence ? valueTicks : majorTicks(valueTicks.length ? valueTicks : values);
  const valueScale = percentScale([...values, ...ticks]);
  const y = (value: number) => 100 - valueScale(value);
  const activeTab = readings.find(({ step }) => step === (tabStep ?? selectedCycle)) ?? readings[readings.length - 1];
  const inspected = readings.find(({ step }) => step === (hoveredStep ?? focusedStep));
  const stepName = flightEvidence || /flight/i.test(axes.x) ? 'Flight' : 'Cycle';

  function pathFor(parts: Reading[][]) {
    return parts.flatMap(part => part.map(({ step, value }, index) => `${index ? 'L' : 'M'}${x(step)} ${y(value)}`)).join(' ');
  }

  function pointLabel(reading: Reading) {
    const value = `${reading.approximate ? 'about ' : ''}${formatReading(reading.value)}`;
    const context = reading.step === selectedCycle ? ', selected cycle'
      : reading.step === earlierCycle ? ', earlier cycle' : '';
    const extra = comparisonValues(reading.step);
    return `${stepName} ${reading.step}: ${value}${unit ? ` ${unit}` : ''}${context}${extra.length ? `; ${extra.join('; ')}` : ''}`;
  }

  function comparisonValues(step: number) {
    return comparisons.map(({ label, samples }) => {
      const value = samples.find(sample => sample.step === step)?.value;
      return `${label}: ${value == null ? 'unavailable' : `${tickFormat.format(value)}${unit ? ` ${unit}` : ''}`}`;
    });
  }

  function handlePointKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(readings.length - 1, index + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = readings.length - 1; break;
      case 'Escape':
        setFocusedStep(undefined);
        setHoveredStep(undefined);
        return;
      default:
        return;
    }

    event.preventDefault();
    setHoveredStep(undefined);
    buttons.current.get(readings[next].step)?.focus();
    setFocusedStep(readings[next].step);
  }

  return (
    <figure className="trend-chart" data-markers-only={markersOnly} aria-label={`${sensor} ${flightEvidence ? 'evidence history' : 'trend'}`} aria-describedby={helpId}>
      <p className="trend-axis-label">{axes.y}</p>
      <div className="trend-chart-frame">
        <div className="trend-value-ticks" aria-hidden="true">
          {ticks.map(value => <span key={value} style={{ top: `${y(value)}%` }}>{tickFormat.format(value)}</span>)}
        </div>
        <div className="trend-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {flightEvidence && <rect className="trend-limit-area" width="100" height={y(flightEvidence.limit)} />}
            {ticks.map(value => (
              <line key={value} className="trend-grid-line" x1="0" x2="100" y1={y(value)} y2={y(value)} vectorEffect="non-scaling-stroke" />
            ))}
            {stepTicks.map(step => (
              <line key={step} className="trend-grid-line trend-grid-cycle" x1={x(step)} x2={x(step)}
                y1="0" y2="100" vectorEffect="non-scaling-stroke" />
            ))}
            {selectedCycle !== undefined && <line className="trend-selection-guide" x1={x(selectedCycle)} x2={x(selectedCycle)}
              y1="0" y2="100" vectorEffect="non-scaling-stroke" />}
            {inspected && inspected.step !== selectedCycle && (
              <line className="trend-inspection-guide" x1={x(inspected.step)} x2={x(inspected.step)}
                y1="0" y2="100" vectorEffect="non-scaling-stroke" />
            )}
            {referenceSegments.length > 0 && <path className="trend-reference-line" d={pathFor(referenceSegments)} vectorEffect="non-scaling-stroke" />}
            {showArea && segments.map(part => part.length > 1 && <path key={part[0].step} className="trend-area"
              d={`${pathFor([part])} L${x(part[part.length - 1].step)} 100 L${x(part[0].step)} 100 Z`} />)}
            {comparisonLines.map(({ label, segments }, index) => <path key={label}
              className={`trend-comparison-line trend-series-${index + 1}`} d={pathFor(segments)} vectorEffect="non-scaling-stroke" />)}
            {!markersOnly && <path className="trend-value-line" d={pathFor(segments)} vectorEffect="non-scaling-stroke" />}
            {flightEvidence && <line className="trend-reference-line trend-example-limit" data-limit={flightEvidence.limit}
              x1="0" x2="100" y1={y(flightEvidence.limit)} y2={y(flightEvidence.limit)} vectorEffect="non-scaling-stroke" />}
          </svg>
          {flightEvidence && <>
            <span className="trend-limit-label" style={{ top: `${y(flightEvidence.limit)}%` }} aria-hidden="true">{flightEvidence.limit}{unit} limit</span>
            <span className="trend-gap-label" aria-hidden="true">{flightEvidence.plotNote ?? 'No intermediate samples'}</span>
          </>}
          {readings.map((reading, index) => (
            <button
              key={reading.step}
              ref={button => {
                if (button) buttons.current.set(reading.step, button);
                else buttons.current.delete(reading.step);
              }}
              type="button"
              className="trend-point"
              aria-label={pointLabel(reading)}
              tabIndex={reading.step === activeTab?.step ? 0 : -1}
              data-inspected={reading.step === inspected?.step}
              data-selected={reading.step === selectedCycle || undefined}
              data-earlier={reading.step === earlierCycle || undefined}
              data-above-limit={flightEvidence && reading.value > flightEvidence.limit || undefined}
              style={{ left: `${x(reading.step)}%`, top: `${y(reading.value)}%` }}
              onFocus={() => {
                setTabStep(reading.step);
                setFocusedStep(reading.step);
              }}
              onBlur={() => setFocusedStep(undefined)}
              onPointerEnter={() => setHoveredStep(reading.step)}
              onPointerLeave={() => setHoveredStep(undefined)}
              onClick={() => {
                setTabStep(reading.step);
                setFocusedStep(reading.step);
                onSelectCycle?.(reading.step);
              }}
              onKeyDown={event => handlePointKey(event, index)}
            >
              {flightEvidence && <span className="trend-point-value" aria-hidden="true">
                {reading.approximate ? '≈' : ''}{formatReading(reading.value)}{unit}
              </span>}
            </button>
          ))}
          {inspected && (
            <span
              className="trend-tooltip"
              data-align={x(inspected.step) < 33 ? 'start' : x(inspected.step) > 67 ? 'end' : undefined}
              style={{ left: `${x(inspected.step)}%`, top: `${y(inspected.value)}%` }}
              aria-hidden="true"
            >
              {stepName} {inspected.step} · {inspected.approximate ? '≈' : ''}{formatReading(inspected.value)}{unit && ` ${unit}`}
              {comparisonValues(inspected.step).map(value => <span key={value}>{value}</span>)}
            </span>
          )}
        </div>
      </div>
      <div className="trend-cycle-ticks" aria-hidden="true">
        {stepTicks.map(step => <span key={step} style={{ left: `${x(step)}%` }}>{flightEvidence && 'Flight '}{step}</span>)}
      </div>
      <p className="trend-axis-label trend-axis-x">{axes.x}</p>
      <figcaption className="trend-legend">
        <span className={markersOnly ? 'trend-prediction-key' : 'trend-values-key'}>{legend}</span>
        {comparisons.map(({ label }, index) => <span className={`trend-comparison-key trend-series-${index + 1}`} key={label}>{label}</span>)}
        {reference && referenceSegments.length > 0 && <span className="trend-reference-key">{reference.label}</span>}
        {selectedCycle !== undefined && <span className="trend-cycle-key">Selected cycle {selectedCycle}</span>}
        {earlierCycle !== undefined && readings.some(({ step }) => step === earlierCycle) && (
          <span className="trend-earlier-key">Earlier cycle {earlierCycle}</span>
        )}
        <span className="trend-instructions" id={helpId}>{axes.y} by {axes.x}. {flightEvidence && `Example limit ${flightEvidence.limit} ${unit}. ${flightEvidence.gap}. `}Use the Left and Right arrow keys to inspect available points.{onSelectCycle && ' Press Enter to select an operating cycle.'}</span>
      </figcaption>
    </figure>
  );
}
