export type Availability<T> =
  | { status: 'available'; data: T }
  | { status: 'unavailable'; reason: string }
  | { status: 'error'; reason: string };

export const cmapssSubsets = ['FD001', 'FD002', 'FD003', 'FD004'] as const;
export const datasetSplits = ['train', 'test'] as const;
export type CmapssSubset = (typeof cmapssSubsets)[number];
export type DatasetSplit = (typeof datasetSplits)[number];

export type DatasetSource = {
  id: string;
  title: string;
  publisher: string;
  kind: 'simulator' | 'telemetry';
  referenceUrl: string;
  archiveSha256: string;
  verification: 'expected-archive-sha256';
};

export type CmapssSource = DatasetSource & { id: 'nasa-cmapss'; publisher: 'NASA'; kind: 'simulator' };

export type UnitIdentity = {
  datasetId: DatasetSource['id'];
  archiveSha256: string;
  subset: string;
  split: DatasetSplit;
  unitId: number | string;
};

export type SensorChannel = {
  id: string;
  name: string;
  /** Null when the source metadata does not establish a unit. */
  unit: string | null;
};

export type OperatingCondition = {
  /** The three source settings, in file order. No regime labels are inferred. */
  settings: readonly [number, number, number];
};

export type CycleObservation = {
  cycle: number;
  condition?: OperatingCondition;
  /** Values in the order of the dataset sensor catalog. */
  readings: readonly (number | null)[];
};

export type UnitSeries = {
  unitId: number;
  observations: readonly CycleObservation[];
};

export type RulGroundTruth = {
  unitId: number;
  atCycle: number;
  remainingCycles: number;
  basis: 'train-run-to-failure' | 'nasa-test-end-rul';
};

export type SensorSplitData = {
  schemaVersion: 1;
  datasetId: CmapssSource['id'];
  archiveSha256: string;
  subset: CmapssSubset;
  split: DatasetSplit;
  units: readonly UnitSeries[];
  /** Supervision/evaluation labels, separate from sensor inputs. */
  groundTruth: readonly RulGroundTruth[];
};

export type SplitArtifact = {
  sha256: string;
  unitCount: number;
  observationCount: number;
};

export type DatasetCatalog = {
  schemaVersion: 1;
  source: CmapssSource;
  generation: string;
  subsets: readonly {
    subset: CmapssSubset;
    splits: Readonly<Record<DatasetSplit, SplitArtifact>>;
  }[];
};

export type DatasetReader = {
  readCatalog(signal?: AbortSignal): Promise<Availability<DatasetCatalog>>;
  readSplit(catalog: DatasetCatalog, subset: CmapssSubset, split: DatasetSplit, signal?: AbortSignal): Promise<Availability<SensorSplitData>>;
};

export type ModelPrediction = {
  input: UnitIdentity & { cycle: number };
  model: { name: string; version: string };
  inference: { timestamp: string; context?: string };
} & (
  | { type: 'rul'; value: number; unit: 'cycles'; uncertainty?: { lower: number; upper: number; level?: number } }
  | { type: 'fault-class'; value: string; confidence?: { probability: number; method: string } }
  | { type: 'anomaly-score'; value: number; scoreDefinition: string }
);

export type PredictionReader = {
  readPredictions(input: UnitIdentity & { cycle: number }): Promise<Availability<readonly ModelPrediction[]>>;
};
