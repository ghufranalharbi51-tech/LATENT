import { simulationSource } from '../../shared/engine-simulation';
import type { Availability, SensorSplitData } from '../data/contracts';
import { cmapssReader } from '../data/datasetReader';

export async function readBenchmark(signal: AbortSignal): Promise<Availability<SensorSplitData>> {
  const catalog = await cmapssReader.readCatalog(signal);
  if (catalog.status !== 'available') return catalog;
  if (catalog.data.source.archiveSha256 !== simulationSource.archiveSha256) {
    return { status: 'unavailable', reason: 'This build does not include the FD001 archive used for the stored model estimates.' };
  }
  return cmapssReader.readSplit(catalog.data, simulationSource.subset, simulationSource.split, signal);
}
