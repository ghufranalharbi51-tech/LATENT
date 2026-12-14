import { useEffect, useState } from 'react';
import SensorTrendChart from '../SensorTrendChart';
import type { Availability, RulGroundTruth, UnitIdentity, UnitSeries } from '../data/contracts';
import { rulPredictionReader, type RulHistory } from '../data/predictions';
import { remainingAtCycle, rulSeries } from '../data/series';

export default function RulEvolution({ source, unit, cycle, truth, stepTicks, onSelectCycle }: {
  source: Omit<UnitIdentity, 'unitId'>;
  unit: UnitSeries;
  cycle: number;
  truth?: RulGroundTruth;
  stepTicks: number[];
  onSelectCycle: (cycle: number) => void;
}) {
  const [result, setResult] = useState<Availability<RulHistory>>();
  const { unitId } = unit;
  const { datasetId, archiveSha256, subset, split } = source;
  useEffect(() => {
    let current = true;
    void rulPredictionReader.readRulHistory({ datasetId, archiveSha256, subset, split, unitId }).then(value => {
      if (current) setResult(value);
    });
    return () => { current = false; };
  }, [datasetId, archiveSha256, subset, split, unitId]);

  const history = result?.status === 'available' ? result.data : undefined;
  const series = rulSeries(unit, history, truth);
  const prediction = series.samples.find(({ step }) => step === cycle)?.value;
  const reference = truth && remainingAtCycle(truth, cycle);
  const hasPredictions = series.samples.some(({ value }) => value !== null);
  const hasReference = series.reference.some(({ value }) => value !== null);

  return <div className="analytics-rul" data-reference-only={!hasPredictions}>
    <div className="cmapss-model-status" role="status">
      <dl className="cmapss-rul-metrics">
        <div><dt>Stored GAT + GRU prediction</dt><dd>{prediction == null ? 'Unavailable' : `${prediction.toFixed(2)} cycles`}</dd></div>
        <div><dt>FD001 reference RUL</dt><dd>{reference === undefined ? 'Unavailable' : `${reference} cycles`}</dd></div>
      </dl>
      {prediction == null && <p className="analytics-empty">{result?.status === 'available' ? `No precomputed estimate at cycle ${cycle}.`
        : result ? result.reason : 'Checking for precomputed FD001 predictions…'}</p>}
    </div>
    {(hasPredictions || hasReference) && <SensorTrendChart key={String(hasPredictions)}
      sensor={hasPredictions ? 'Precomputed GAT + GRU' : 'FD001 reference RUL'}
      legend={hasPredictions ? 'Stored prediction' : 'FD001 terminal-label reference'} unit="cycles"
      axes={{ x: 'Operating cycle', y: 'RUL (cycles)' }}
      samples={hasPredictions ? series.samples : series.reference} stepTicks={stepTicks} valueTicks={series.valueTicks}
      reference={hasPredictions && hasReference ? { label: 'FD001 terminal-label reference', samples: series.reference } : undefined}
      selectedCycle={cycle} onSelectCycle={onSelectCycle}
      noData={<p className="analytics-empty">No verified RUL points in this window.</p>} />}
  </div>;
}
