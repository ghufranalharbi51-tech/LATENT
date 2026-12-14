import { useEffect, useState } from 'react';
import { engineSimulationUnits, simulationSource } from '../../shared/engine-simulation';
import { readBenchmark } from '../dashboard/benchmark';
import { rulPredictionReader } from '../data/predictions';
import type { FleetBenchmark } from './metrics';

// Static FD001 artifacts are verified once and can be reused across workspace visits.
// Cache only the completed result for the same exact mapping.
let lastBenchmark: { mapping: string; units: FleetBenchmark } | undefined;

export function useFleetBenchmark(mappings: Readonly<Record<string, number>> = engineSimulationUnits) {
  const mapping = JSON.stringify(Object.entries(mappings).sort(([a], [b]) => a.localeCompare(b)));
  const cached = lastBenchmark?.mapping === mapping ? lastBenchmark : undefined;
  const [result, setResult] = useState(cached);
  const [settledMapping, setSettledMapping] = useState(cached?.mapping);
  const [error, setError] = useState<string>();
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (!Object.keys(mappings).length) { setSettledMapping(mapping); return; }
      if (!request && lastBenchmark?.mapping === mapping) {
        setResult(lastBenchmark);
        setSettledMapping(mapping);
        return;
      }
      const result = await readBenchmark(controller.signal);
      if (controller.signal.aborted) return;
      if (result.status !== 'available') {
        setError(result.reason);
        setSettledMapping(mapping);
        return;
      }
      const { data } = result;
      const entries = Object.entries(mappings).flatMap(([engine, unitId]) => {
        const unit = data.units.find(item => item.unitId === unitId);
        const truth = data.groundTruth.find(item => item.unitId === unitId);
        return unit ? [{ engine, unit, truth }] : [];
      });
      const histories = await Promise.all(entries.map(async ({ engine, unit, truth }) => {
        const history = await rulPredictionReader.readRulHistory({ ...simulationSource, unitId: unit.unitId });
        return [engine, { unit, truth, predictions: history.status === 'available' ? history.data : undefined }] as const;
      }));
      if (controller.signal.aborted) return;
      const complete = { mapping, units: Object.fromEntries(histories) };
      if (histories.every(([, entry]) => entry.predictions !== undefined)) lastBenchmark = complete;
      setError(undefined);
      setResult(complete);
      setSettledMapping(mapping);
    }
    void load();
    return () => controller.abort();
    // The stable signature changes precisely when mapping values change.
  }, [request, mapping]);

  return { units: result?.mapping === mapping ? result.units : {}, loading: settledMapping !== mapping, error, retry() {
    setError(undefined);
    setSettledMapping(undefined);
    setRequest(current => current + 1);
  } };
}
