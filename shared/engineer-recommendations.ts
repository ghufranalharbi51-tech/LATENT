import { record } from './decision-contract.ts';
import { recordIdPattern } from './operational-contract.ts';

export const qualificationLabels = {
  thermal: 'Thermal', vibration: 'Vibration', pressure: 'Pressure', performance: 'Performance',
} as const;

export type EngineerRecommendation = {
  staffId: string;
  qualification: keyof typeof qualificationLabels;
  availability: 'available' | 'busy' | null;
  relevantCompletions: number;
  activeCases: number;
};

const isCount = (value: unknown): value is number => typeof value === 'number'
  && Number.isSafeInteger(value) && value >= 0;

export function readEngineerRecommendations(raw: unknown): EngineerRecommendation[] | undefined {
  if (!Array.isArray(raw) || raw.length > 3) return;
  const result: EngineerRecommendation[] = [];
  for (const entry of raw) {
    const candidate = record(entry);
    if (!candidate) return;
    const { staffId, qualification, availability, relevantCompletions, activeCases } = candidate;
    if (typeof staffId !== 'string' || !recordIdPattern.test(staffId) || result.some(item => item.staffId === staffId)
      || typeof qualification !== 'string' || !Object.prototype.hasOwnProperty.call(qualificationLabels, qualification)
      || (availability !== null && availability !== 'available' && availability !== 'busy')
      || !isCount(relevantCompletions) || !isCount(activeCases)) return;
    result.push({ staffId, qualification: qualification as EngineerRecommendation['qualification'],
      availability, relevantCompletions, activeCases });
  }
  return result;
}
