import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import SensorTrendChart from '../SensorTrendChart';
import { cmapssChannels } from '../data/cmapss';
import type { CycleObservation, SensorSplitData, UnitSeries } from '../data/contracts';
import { analyticsCycleTicks, analyticsWindow, summarizeSensor } from '../data/engineAnalytics';
import { compareSensorCycles, sensorSeries } from '../data/series';
import CompareSensors from './CompareSensors';
import RulEvolution from './RulEvolution';
import SensorLandscape from './SensorLandscape';

const tabs = [
  { id: 'rul', label: 'RUL evolution' },
  { id: 'sensors', label: 'Compare sensors' },
  { id: 'history', label: 'Historical comparison' },
] as const;
type Tab = (typeof tabs)[number]['id'];
const signed = new Intl.NumberFormat('en', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });

export default function UnitAnalytics({ data, unit, engine, initialChannel, footer }: {
  data: SensorSplitData;
  unit: UnitSeries;
  engine: string;
  initialChannel: number;
  footer: (observation: CycleObservation) => ReactNode;
}) {
  const [channelIndex, setChannelIndex] = useState(initialChannel);
  const [selectedCycle, setSelectedCycle] = useState<number>();
  const [comparisonCycle, setComparisonCycle] = useState<number>();
  const [windowSize, setWindowSize] = useState(0);
  const [tab, setTab] = useState<Tab>('rul');
  const window = useMemo(() => analyticsWindow(unit, windowSize), [unit, windowSize]);
  const channels = useMemo(() => cmapssChannels.map((_, index) => {
    const series = sensorSeries(window, index);
    return { series, stats: summarizeSensor(series.samples) };
  }), [window]);

  const firstCycle = window.observations[0].cycle;
  const lastCycle = window.observations[window.observations.length - 1].cycle;
  const index = window.observations.findIndex(item => item.cycle === selectedCycle);
  const cycleIndex = index >= 0 ? index : window.observations.length - 1;
  const observation = window.observations[cycleIndex];
  const { cycle } = observation;
  const earlier = window.observations.slice(0, cycleIndex);
  const baseline = earlier.find(item => item.cycle === comparisonCycle) ?? earlier[earlier.length - 1];
  const channel = cmapssChannels[channelIndex];
  const { series, stats } = channels[channelIndex];
  const value = observation.readings[channelIndex];
  const stepTicks = analyticsCycleTicks(firstCycle, lastCycle);
  const unitSuffix = channel.unit ? ` ${channel.unit}` : '';
  const truth = data.groundTruth.find(entry => entry.unitId === unit.unitId);
  const cycleSpan = firstCycle === lastCycle ? `Cycle ${firstCycle}` : `Cycles ${firstCycle}–${lastCycle}`;

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, current: number) {
    const positions = new Map([['ArrowLeft', (current + tabs.length - 1) % tabs.length],
      ['ArrowRight', (current + 1) % tabs.length], ['Home', 0], ['End', tabs.length - 1]]);
    const next = positions.get(event.key);
    if (next === undefined) return;
    const target = tabs[next].id;
    event.preventDefault();
    setTab(target);
    document.getElementById(`analytics-tab-${target}`)?.focus();
  }

  return <>
    <div className="analytics-grid">
      <SensorLandscape selected={channelIndex} behavior={channels.map(item => item.stats.behavior)} onSelect={setChannelIndex} />
      <div className="analytics-workbench">
        <section className="cmapss-sensor-panel" aria-labelledby="fd001-sensor-heading">
          <header className="analytics-sensor-summary">
            <div className="analytics-sensor-heading">
              <p className="analytics-kicker">Selected channel / {channel.id}</p>
              <h2 id="fd001-sensor-heading">{channel.name}</h2>
            </div>
            <div className="analytics-readout" aria-live="polite" aria-atomic="true">
              <dl className="analytics-selected-reading">
                <div><dt>Cycle {cycle} reading · {channel.unit ?? 'unit unspecified'}</dt><dd>{value ?? 'Unavailable'}</dd></div>
              </dl>
              <dl className="analytics-statistics" aria-label="Analysis window statistics">
                <div><dt>Minimum</dt><dd>{stats.min === undefined ? '—' : `${stats.min}${unitSuffix}`}</dd></div>
                <div><dt>Maximum</dt><dd>{stats.max === undefined ? '—' : `${stats.max}${unitSuffix}`}</dd></div>
                <div><dt>Change</dt><dd>{stats.change === undefined ? '—' : `${signed.format(stats.change)}${unitSuffix}`}</dd></div>
              </dl>
            </div>
            {stats.change !== undefined && (stats.firstCycle !== firstCycle || stats.lastCycle !== lastCycle)
              && <p className="analytics-empty">Change uses available endpoints at cycles {stats.firstCycle} and {stats.lastCycle}.</p>}
          </header>
          <div className="analytics-trend-heading">
            <h3>Sensor evolution</h3>
            <div className="analytics-window-control">
              <span>{cycleSpan}</span>
              {unit.observations.length > 20 && <select aria-label="Analysis window" value={windowSize}
                onChange={event => {
                  const size = Number(event.target.value);
                  const newWindow = analyticsWindow(unit, size);
                  if (cycle < newWindow.observations[0].cycle) setSelectedCycle(newWindow.observations[0].cycle);
                  setWindowSize(size);
                  setComparisonCycle(undefined);
                }}>
                <option value={0}>Full run</option>
                <option value={20}>Last 20 cycles</option>
                {unit.observations.length > 50 && <option value={50}>Last 50 cycles</option>}
              </select>}
            </div>
          </div>
          <SensorTrendChart key={`${channel.id}:${windowSize}`} sensor={channel.id} legend="Recorded sensor values" unit={channel.unit}
            axes={{ x: 'Operating cycle', y: `${channel.id} (${channel.unit ?? 'unit unspecified'})` }}
            samples={series.samples} stepTicks={stepTicks} valueTicks={series.valueTicks}
            selectedCycle={cycle} earlierCycle={tab === 'history' ? baseline?.cycle : undefined} showArea
            onSelectCycle={setSelectedCycle} noData={<p className="analytics-empty">No readings for the selected channel.</p>} />
          <label className="analytics-slider">
            <span className="screen-reader-only">Operating cycle</span>
            <input id="fd001-cycle" type="range" min={0} max={window.observations.length - 1} value={cycleIndex}
              disabled={window.observations.length < 2} aria-valuetext={`Cycle ${cycle}`}
              onChange={event => setSelectedCycle(window.observations[Number(event.target.value)].cycle)} />
          </label>
        </section>

        <div className="analytics-tabs" role="tablist" aria-label="Engine analyses">
          {tabs.map(({ id, label }, position) => <button type="button" key={id} role="tab" id={`analytics-tab-${id}`}
            aria-controls={`analytics-panel-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)} onKeyDown={event => moveTab(event, position)}>{label}</button>)}
        </div>
        <section className="analytics-secondary" id="analytics-panel-rul" role="tabpanel" tabIndex={0}
          aria-labelledby="analytics-tab-rul" hidden={tab !== 'rul'}>
          <RulEvolution unit={window} source={data} cycle={cycle} truth={truth} stepTicks={stepTicks} onSelectCycle={setSelectedCycle} />
        </section>
        <section className="analytics-secondary" id="analytics-panel-sensors" role="tabpanel" tabIndex={0}
          aria-labelledby="analytics-tab-sensors" hidden={tab !== 'sensors'}>
          <CompareSensors unit={window} selected={channelIndex} cycle={cycle} stepTicks={stepTicks} onSelectCycle={setSelectedCycle} />
        </section>
        <section className="analytics-secondary cmapss-comparison" id="analytics-panel-history" role="tabpanel" tabIndex={0}
          aria-labelledby="analytics-tab-history" hidden={tab !== 'history'}>
          <div className="analytics-tab-context">
            <p>{engine} · FD001 test unit {unit.unitId} · {cycleSpan} · {channel.id}</p>
            {baseline && <label>Earlier cycle <select id="fd001-earlier-cycle" value={baseline.cycle}
              onChange={event => setComparisonCycle(Number(event.target.value))}>
              {earlier.map(item => <option key={item.cycle} value={item.cycle}>{item.cycle}</option>)}
            </select></label>}
          </div>
          <HistoricalReadings unit={window} channelIndex={channelIndex} current={observation} earlier={baseline} />
        </section>
      </div>
    </div>
    {footer(observation)}
  </>;
}

function HistoricalReadings({ unit, channelIndex, current, earlier }: {
  unit: UnitSeries;
  channelIndex: number;
  current: CycleObservation;
  earlier?: CycleObservation;
}) {
  const channel = cmapssChannels[channelIndex];
  const unitSuffix = channel.unit ? ` ${channel.unit}` : '';
  const value = current.readings[channelIndex];
  const earlierValue = earlier?.readings[channelIndex];
  const comparison = earlier && compareSensorCycles(unit, channelIndex, earlier.cycle, current.cycle);
  return <>
    <dl className="cmapss-reading" aria-live="polite">
      <div><dt>Current · Cycle {current.cycle}</dt><dd>{value == null ? 'Unavailable' : `${value}${unitSuffix}`}</dd></div>
      <div><dt>{earlier ? `Earlier · Cycle ${earlier.cycle}` : 'Earlier observation'}</dt>
        <dd>{earlierValue == null ? 'Unavailable' : `${earlierValue}${unitSuffix}`}</dd></div>
      <div><dt>Change in {channel.id}</dt><dd>{comparison ? `${signed.format(comparison.change)}${unitSuffix}` : 'Unavailable'}</dd></div>
    </dl>
    <p className="analytics-empty">{!earlier ? 'No earlier observation in this engine’s selected window.'
      : !comparison ? 'A reading is missing for one of the selected cycles.'
      : 'Same assigned simulator unit. Operating settings may differ between the two observations.'}</p>
  </>;
}
