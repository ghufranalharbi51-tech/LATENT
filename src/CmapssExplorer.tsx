import { useEffect, useState } from 'react';
import { benchmarkEvidenceForUnit, simulationSource } from '../shared/engine-simulation';
import predictionManifest from '../shared/fd001-prediction-manifest.json';
import { cmapssChannels } from './data/cmapss';
import type { Availability, CmapssSubset, CycleObservation, DatasetCatalog, DatasetReader, DatasetSplit, SensorSplitData } from './data/contracts';
import { cmapssReader } from './data/datasetReader';
import { rulArchiveSha256 } from './data/predictions';
import UnitAnalytics from './engine-analytics/UnitAnalytics';
import './cmapss-explorer.css';

const defaultChannel = cmapssChannels.findIndex(({ id }) => id === 'T30');
type ChannelRequest = { index: number; requestedSensor?: string };

export default function CmapssExplorer({ engine, unitId, requestedSensor, reader = cmapssReader }: {
  engine: string;
  unitId: number;
  requestedSensor?: string;
  reader?: DatasetReader;
}) {
  const requestedIndex = cmapssChannels.findIndex(({ id }) => id === requestedSensor);
  const initialChannel = requestedIndex >= 0 ? requestedIndex : defaultChannel;
  return (
    <section className="cmapss-explorer" aria-labelledby="fd001-explorer-heading">
      <h2 id="fd001-explorer-heading" className="screen-reader-only">FD001 simulation evidence</h2>
      {requestedSensor !== undefined && requestedIndex < 0 && <p className="analytics-route-note" role="status">
        The requested sensor is unavailable in FD001. Showing T30.
      </p>}
      <DatasetCatalogView reader={reader} engine={engine} unitId={unitId} channel={{ index: initialChannel, requestedSensor }} />
    </section>
  );
}

function DatasetCatalogView({ reader, engine, unitId, channel }: {
  reader: DatasetReader; engine: string; unitId: number; channel: ChannelRequest;
}) {
  const [catalog, setCatalog] = useState<Availability<DatasetCatalog>>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void reader.readCatalog(controller.signal).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    });
    return () => controller.abort();
  }, [reader, attempt]);

  if (!catalog) return <p className="cmapss-status" role="status">Checking for verified dataset files…</p>;
  if (catalog.status !== 'available') return (
    <div className="cmapss-status">
      <p role="status">{catalog.reason}</p>
      <button type="button" className="quiet-button cmapss-retry" onClick={() => {
        setCatalog(undefined);
        setAttempt(value => value + 1);
      }}>Check again</button>
    </div>
  );
  return <LinkedUnitView key={catalog.data.generation} catalog={catalog.data} reader={reader} engine={engine} unitId={unitId} channel={channel} />;
}

function LinkedUnitView({ catalog, reader, engine, unitId, channel }: {
  catalog: DatasetCatalog; reader: DatasetReader; engine: string; unitId: number; channel: ChannelRequest;
}) {
  const [state, setState] = useState<Availability<SensorSplitData>>();
  const [attempt, setAttempt] = useState(0);
  const { datasetId, archiveSha256, subset, split } = simulationSource;
  const matchingCatalog = catalog.source.id === datasetId && catalog.source.archiveSha256 === archiveSha256;

  useEffect(() => {
    if (!matchingCatalog) return;
    const controller = new AbortController();
    void reader.readSplit(catalog, subset, split, controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result);
    });
    return () => controller.abort();
  }, [catalog, reader, matchingCatalog, subset, split, attempt]);

  const data = state?.status === 'available' ? state.data : undefined;
  const unit = data?.units.find(entry => entry.unitId === unitId && entry.observations.length > 0);
  const terminal = benchmarkEvidenceForUnit(unitId);
  const footer = (observation?: CycleObservation) => <BenchmarkProvenance catalog={catalog} subset={subset} split={split}
    observation={observation} terminalCycle={terminal?.input.cycle} />;
  return (
    <div className="cmapss-content" data-unit={unitId}>
      {!matchingCatalog ? <p className="cmapss-status" role="status">The verified FD001 archive for this engine is unavailable.</p>
        : data && unit ? <UnitAnalytics key={JSON.stringify([engine, channel.requestedSensor])} data={data} unit={unit} engine={engine}
          initialChannel={channel.index} footer={footer} />
        : <div className="cmapss-status">
          <p role="status">{data ? `No simulation observations for test unit ${unitId}.`
            : state?.status !== 'available' && state?.reason || 'Verifying the assigned simulation data…'}</p>
          {state && !data && <button type="button" className="quiet-button cmapss-retry" onClick={() => {
            setState(undefined);
            setAttempt(value => value + 1);
          }}>Retry sensor data</button>}
        </div>}
      {matchingCatalog && !unit && footer()}
    </div>
  );
}

function BenchmarkProvenance({ catalog, subset, split, observation, terminalCycle }: {
  catalog: DatasetCatalog;
  subset: CmapssSubset;
  split: DatasetSplit;
  observation?: CycleObservation;
  terminalCycle?: number;
}) {
  const files = catalog.subsets.find(entry => entry.subset === subset)?.splits[split];
  const hasModel = subset === 'FD001' && catalog.source.archiveSha256 === rulArchiveSha256;

  return (
    <footer className="cmapss-source">
      <a className="cmapss-source-link" href={catalog.source.referenceUrl} title={catalog.source.title}>NASA {subset} · Simulation evidence</a>
      <div className="analytics-source-actions">
        {observation && <details className="cmapss-settings" name="analytics-source">
          <summary>Operating settings</summary>
          <div className="cmapss-provenance-body">
            <p>Cycle {observation.cycle} · Source file order</p>
            {observation.condition ? <dl>{observation.condition.settings.map((value, index) => <div key={index}>
              <dt>Setting {index + 1}</dt><dd>{value}</dd>
            </div>)}</dl> : <p>Unavailable for this observation.</p>}
          </div>
        </details>}
        <details className="cmapss-provenance" name="analytics-source">
          <summary>Methodology</summary>
          <div className="cmapss-provenance-body">
            <h3>Sensor behavior and statistics</h3>
            <p>Within the displayed window, stable means all available readings are identical at recorded precision.
              With five or more readings, Spearman’s rank correlation with operating cycle classifies rising at ρ ≥ 0.60
              and falling at ρ ≤ −0.60. Tied values use average ranks. Other nonconstant series are variable.
              Fewer than two readings are insufficient. These labels describe patterns in this window.</p>
            <p>Change is the last minus the first available reading. Mixed-unit comparisons scale each sensor to its own
              window minimum and maximum (0–1). Constant channels normalize to 0. Missing readings stay missing.</p>
            <h3>Simulation and RUL</h3>
            <p>FD001 test units are assigned simulator benchmarks. Aircraft and training alerts are illustrative.</p>
            {hasModel && <p>Stored GAT + GRU estimates start at cycle 10 and are capped at 125 cycles. The
              FD001 reference adds the cycles between the selected and terminal observations to NASA’s terminal label. Decision Assistant uses the
              assigned terminal snapshot{terminalCycle ? ` at cycle ${terminalCycle}` : ''}.</p>}
            {hasModel && <p>Archive distribution via a pinned public FD001 mirror. The training rows match the notebook workbook.</p>}
            {files && <p>{subset} {split} split · {files.unitCount.toLocaleString('en')} units · {files.observationCount.toLocaleString('en')} observations</p>}
            <dl>
              <div><dt>Source archive SHA-256</dt><dd><code>{catalog.source.archiveSha256}</code></dd></div>
              {files && <div><dt>Normalized split SHA-256</dt><dd><code>{files.sha256}</code></dd></div>}
              {hasModel && <>
                <div><dt>GAT + GRU model SHA-256</dt><dd><code>{predictionManifest.modelVersion}</code></dd></div>
                <div><dt>Stored prediction SHA-256</dt><dd><code>{predictionManifest.splits[split]}</code></dd></div>
              </>}
            </dl>
          </div>
        </details>
      </div>
    </footer>
  );
}
