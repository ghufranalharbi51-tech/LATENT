import type { CmapssSource, CmapssSubset, DatasetSplit, SensorChannel, SensorSplitData, UnitSeries } from './contracts.ts';

export const cmapssSource: Omit<CmapssSource, 'archiveSha256'> = {
  id: 'nasa-cmapss',
  title: 'C-MAPSS Aircraft Engine Simulator Data',
  publisher: 'NASA',
  kind: 'simulator',
  referenceUrl: 'https://data.nasa.gov/dataset/c-mapss-aircraft-engine-simulator-data',
  verification: 'expected-archive-sha256',
};

export const cmapssChannels = [
  { id: 'T2', name: 'Fan inlet total temperature', unit: '°R' },
  { id: 'T24', name: 'LPC outlet total temperature', unit: '°R' },
  { id: 'T30', name: 'HPC outlet total temperature', unit: '°R' },
  { id: 'T50', name: 'LPT outlet total temperature', unit: '°R' },
  { id: 'P2', name: 'Fan inlet pressure', unit: 'psia' },
  { id: 'P15', name: 'Bypass duct total pressure', unit: 'psia' },
  { id: 'P30', name: 'HPC outlet total pressure', unit: 'psia' },
  { id: 'Nf', name: 'Physical fan speed', unit: 'rpm' },
  { id: 'Nc', name: 'Physical core speed', unit: 'rpm' },
  { id: 'epr', name: 'Engine pressure ratio', unit: 'ratio' },
  { id: 'Ps30', name: 'HPC outlet static pressure', unit: 'psia' },
  { id: 'phi', name: 'Fuel flow to HPC outlet static pressure ratio', unit: 'lbm/(s·psi)' },
  { id: 'NRf', name: 'Corrected fan speed', unit: 'rpm' },
  { id: 'NRc', name: 'Corrected core speed', unit: 'rpm' },
  { id: 'BPR', name: 'Bypass ratio', unit: 'ratio' },
  { id: 'farB', name: 'Burner fuel-to-air ratio', unit: 'ratio' },
  { id: 'htBleed', name: 'Bleed enthalpy', unit: null },
  { id: 'Nf_dmd', name: 'Demanded fan speed', unit: 'rpm' },
  { id: 'PCNfR_dmd', name: 'Demanded corrected fan speed', unit: 'rpm' },
  { id: 'W31', name: 'HPT coolant bleed flow', unit: 'lbm/s' },
  { id: 'W32', name: 'LPT coolant bleed flow', unit: 'lbm/s' },
] as const satisfies readonly SensorChannel[];

export const cmapssUnitCounts: Readonly<Record<CmapssSubset, Readonly<Record<DatasetSplit, number>>>> = {
  FD001: { train: 100, test: 100 },
  FD002: { train: 260, test: 259 },
  FD003: { train: 100, test: 100 },
  FD004: { train: 249, test: 248 },
};

const numberToken = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function readRows(text: string, file: string, columns: number) {
  return text.split(/\r?\n/).flatMap((line, index) => {
    const fields = line.trim().split(/\s+/);
    if (!line.trim()) return [];
    const values = fields.map(Number);
    if (fields.length !== columns || fields.some((field, i) => !numberToken.test(field) || !Number.isFinite(values[i]))) {
      throw new Error(`${file}:${index + 1}: expected ${columns} finite numeric columns.`);
    }
    return [{ values, line: index + 1 }];
  });
}

type SplitSource = {
  subset: CmapssSubset;
  split: DatasetSplit;
  archiveSha256: string;
  observations: string;
  testRul?: string;
};

/** Parse official file layout without inferring any diagnoses or modifying recorded values. */
export function normalizeCmapssSplit({ subset, split, archiveSha256, observations, testRul }: SplitSource): SensorSplitData {
  const filename = `${split}_${subset}.txt`;
  const rows = readRows(observations, filename, 5 + cmapssChannels.length);
  const units: { unitId: number; observations: UnitSeries['observations'][number][] }[] = [];
  for (const { values, line } of rows) {
    const [unitId, cycle, setting1, setting2, setting3, ...readings] = values;
    if (!Number.isSafeInteger(unitId) || unitId < 1 || !Number.isSafeInteger(cycle) || cycle < 1) {
      throw new Error(`${filename}:${line}: unit and cycle must be positive integers.`);
    }
    let unit = units[units.length - 1];
    if (unit?.unitId !== unitId) {
      if (unitId !== units.length + 1 || cycle !== 1) {
        throw new Error(`${filename}:${line}: expected the next unit to begin at cycle 1.`);
      }
      unit = { unitId, observations: [] };
      units.push(unit);
    }
    if (cycle <= (unit.observations[unit.observations.length - 1]?.cycle ?? 0)) {
      throw new Error(`${filename}:${line}: cycles must increase within a unit.`);
    }
    unit.observations.push({ cycle, condition: { settings: [setting1, setting2, setting3] }, readings });
  }
  if (!units.length) throw new Error(`${filename}: no observations.`);

  if (split === 'train' && testRul !== undefined) throw new Error('Test RUL labels cannot be imported with training inputs.');
  const labels = split === 'test' ? readRows(testRul ?? '', `RUL_${subset}.txt`, 1) : [];
  if (split === 'test' && (labels.length !== units.length || labels.some(({ values: [label] }) => !Number.isSafeInteger(label) || label < 0))) {
    throw new Error(`RUL_${subset}.txt: expected one nonnegative integer for each numeric test unit ID.`);
  }

  return {
    schemaVersion: 1, datasetId: cmapssSource.id, archiveSha256, subset, split,
    units,
    groundTruth: units.map(({ unitId, observations }) => ({
      unitId,
      atCycle: observations[observations.length - 1].cycle,
      remainingCycles: split === 'train' ? 0 : labels[unitId - 1].values[0],
      basis: split === 'train' ? 'train-run-to-failure' : 'nasa-test-end-rul',
    })),
  };
}
