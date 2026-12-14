import { useState } from 'react';
import SensorTrendChart from '../SensorTrendChart';
import { cmapssChannels } from '../data/cmapss';
import type { UnitSeries } from '../data/contracts';
import { normalizeSensor } from '../data/engineAnalytics';
import { sensorSeries } from '../data/series';

const maxAdditionalChannels = 3;
const normalizedFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });

export default function CompareSensors({ unit, selected, cycle, stepTicks, onSelectCycle }: {
  unit: UnitSeries;
  selected: number;
  cycle: number;
  stepTicks: number[];
  onSelectCycle: (cycle: number) => void;
}) {
  const [chosen, setChosen] = useState<number[]>();
  const channel = cmapssChannels[selected];
  const match = cmapssChannels.findIndex((item, index) => item.id === 'T50' && channel.unit === item.unit && index !== selected);
  const similar = cmapssChannels.findIndex((item, index) => item.unit === channel.unit && index !== selected);
  const defaultComparison = match >= 0 ? match : similar >= 0 ? similar : (selected + 1) % cmapssChannels.length;
  const additional = (chosen ?? [defaultComparison]).filter(index => index !== selected);
  const collection = [selected, ...additional].map(index => ({ channel: cmapssChannels[index], ...sensorSeries(unit, index) }));
  const normalized = collection.length > 1 && (channel.unit === null || collection.some(item => item.channel.unit !== channel.unit));
  const series = collection.map(({ channel, samples, valueTicks }) => ({
    label: channel.id,
    raw: samples.find(sample => sample.step === cycle)?.value,
    samples: normalized ? normalizeSensor(samples) : samples,
    valueTicks,
    unit: channel.unit,
  }));
  const [primary, ...secondary] = series.filter(item => item.samples.some(sample => sample.value !== null));
  const unitLabel = normalized ? null : channel.unit;
  const yLabel = normalized ? 'Normalized reading (0–1)' : `Sensor reading${unitLabel ? ` (${unitLabel})` : ' · unit unspecified'}`;

  return <div className="analytics-compare" data-normalized={normalized}>
    <div className="analytics-tab-context">
      <p>{normalized ? 'Min–max normalized within this window.'
        : collection.length > 1 ? `Recorded values · ${channel.unit}` : 'Select an additional channel to compare patterns.'}</p>
      <details className="analytics-compare-picker">
        <summary>Channels · {collection.length}</summary>
        <fieldset>
          <legend className="screen-reader-only">Additional comparison channels, up to three</legend>
          {cmapssChannels.map((item, index) => <label key={item.id}>
            <input type="checkbox" value={item.id} checked={selected === index || additional.includes(index)}
              disabled={selected === index || (additional.length >= maxAdditionalChannels && !additional.includes(index))}
              onChange={event => setChosen(event.target.checked ? [...additional, index] : additional.filter(value => value !== index))} />
            <span><strong>{item.id}</strong> {item.name}{selected === index && ' (selected channel)'}</span>
          </label>)}
        </fieldset>
      </details>
    </div>
    {primary ? <SensorTrendChart key={`${selected}:${normalized}:${primary.label}`} sensor="Sensor comparison" legend={primary.label} unit={unitLabel}
      samples={primary.samples} comparisons={secondary} axes={{ x: 'Operating cycle', y: yLabel }}
      stepTicks={stepTicks} valueTicks={normalized ? [0, 1] : series.flatMap(item => item.valueTicks)}
      selectedCycle={cycle} onSelectCycle={onSelectCycle} formatReading={normalized ? value => normalizedFormat.format(value) : undefined}
      noData={<p>No recorded values in this window.</p>} /> : <p className="analytics-empty">No recorded values in this window.</p>}
    <div className="analytics-comparison-readings" aria-label={`Original readings at cycle ${cycle}`}>
      <p>Cycle {cycle} · Original readings</p>
      <dl>
        {series.map(item => {
          const value = item.samples.find(sample => sample.step === cycle)?.value;
          return <div key={item.label} data-channel={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.raw == null ? 'Unavailable' : `${item.raw}${item.unit ? ` ${item.unit}` : ''}`}</dd>
            {normalized && value != null && <dd className="analytics-normalized">{normalizedFormat.format(value)} normalized</dd>}
          </div>;
        })}
      </dl>
    </div>
  </div>;
}
