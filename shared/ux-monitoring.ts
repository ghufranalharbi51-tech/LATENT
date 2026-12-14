import { record } from './decision-contract.ts';

export const uxMonitoringPath = '/api/ux-monitoring';
export type UxMonitoring = { windowDays: 30; accounts: number; events: number; repeatedErrors: number;
  hesitation: number; guidance: number; contrast: number; unclassifiedAccessibility: number };
export function readUxMonitoring(value: unknown): UxMonitoring | undefined {
  const data = record(value);
  if (!data || data.windowDays !== 30) return;
  const keys = ['accounts','events','repeatedErrors','hesitation','guidance','contrast','unclassifiedAccessibility'] as const;
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!keys.every(key => valid(data[key]))) return;
  const { accounts, events, repeatedErrors, hesitation, guidance, contrast, unclassifiedAccessibility } = data as UxMonitoring;
  if (accounts > events || repeatedErrors + hesitation > guidance || guidance + contrast + unclassifiedAccessibility !== events) return;
  return { windowDays: 30, accounts, events, repeatedErrors, hesitation, guidance, contrast, unclassifiedAccessibility };
}
