const personas = new Map([
  ['TEST-SUP-001', { name: 'Sara Al-Otaibi', photoUrl: new URL('./personas/hanan.png', import.meta.url).href }],
  ['TEST-ENG-001', { name: 'Hanan Al-Harbi', photoUrl: new URL('./personas/sara.png', import.meta.url).href }],
]);

export function simulationPersona(datasetKey?: string, staffId?: string) {
  return datasetKey === 'phase4_development' && staffId ? personas.get(staffId) : undefined;
}
