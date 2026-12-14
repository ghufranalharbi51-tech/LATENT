type Point = { label: string; value: number; approximate?: boolean };

export default function ObservationComparison({ points, unit, limit, limitLabel }: {
  points: readonly Point[];
  unit: string;
  limit?: number;
  limitLabel: string;
}) {
  const values = [...points.map(point => point.value), ...(limit === undefined ? [] : [limit])];
  const lo = Math.min(...values), hi = Math.max(...values);
  const padding = (hi - lo || Math.abs(hi) || 1) * .12;
  const position = (value: number) => 4 + 92 * (value - lo + padding) / (hi - lo + 2 * padding);
  const format = (value: number) => `${value.toLocaleString('en-GB', { maximumFractionDigits: 8 })} ${unit}`;
  const change = points.length === 2 ? points[1].value - points[0].value : undefined;

  return <figure className="observation-comparison">
    <svg viewBox="0 0 100 23" preserveAspectRatio="none" aria-hidden="true">
      <path d="M4 12H96" vectorEffect="non-scaling-stroke" />
      {limit !== undefined && <line x1={position(limit)} x2={position(limit)} y1="4" y2="20" vectorEffect="non-scaling-stroke" />}
      {points.map((point, index) => <line key={index} className="observation-marker" data-later={index > 0 || undefined}
        x1={position(point.value)} x2={position(point.value)} y1={index ? 12 : 7} y2={index ? 17 : 12} vectorEffect="non-scaling-stroke" />)}
    </svg>
    <dl>{points.map((point, index) => <div key={index} data-later={index > 0 || undefined}>
      <dt>{point.label}</dt><dd>{point.approximate && '≈'}{format(point.value)}</dd>
    </div>)}{limit !== undefined && <div data-threshold><dt>{limitLabel}</dt><dd>{format(limit)}</dd></div>}</dl>
    {change !== undefined && <figcaption>Recorded {change > 0 ? 'increase' : change < 0 ? 'decrease' : 'change'} · {points.some(point => point.approximate) && '≈'}{format(Math.abs(change))} · Observations only</figcaption>}
  </figure>;
}
