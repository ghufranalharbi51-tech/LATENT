import { pageNames, rules, type AdaptivePage, type EventCategory } from '../src/adaptive/rules.ts';
import { record } from './decision-contract.ts';

export type UxLogSnapshot = {
  timestamp: string;
  page: AdaptivePage;
  category: EventCategory;
  observed: string;
  offered: string;
  status: 'shown' | 'dismissed';
};
export type StoredBatch = { created_at: string; entries: UxLogSnapshot[] };

export const uxLogPath = '/api/ux-log';
export const maxSnapshotEntries = 20;
export const maxStoredBatches = 5;
export const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const categories = new Set<EventCategory>([
  ...Object.values(rules).map(rule => rule.category), 'Navigation', 'Accessibility', 'Hesitation',
]);
const date = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 35 && Number.isFinite(Date.parse(value));

export function parseLogEntry(value: unknown): UxLogSnapshot | undefined {
  const item = record(value);
  if (!item) return;
  const { timestamp, page, category, observed, offered, status } = item;
  if (!date(timestamp) || typeof page !== 'string' || !Object.prototype.hasOwnProperty.call(pageNames, page)
    || typeof category !== 'string' || !categories.has(category as EventCategory)
    || typeof observed !== 'string' || observed.length > 400
    || typeof offered !== 'string' || offered.length > 400
    || (status !== 'shown' && status !== 'dismissed')) return;
  return { timestamp, page: page as AdaptivePage, category: category as EventCategory, observed, offered, status };
}

export function parseLogEntries(value: unknown): UxLogSnapshot[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxSnapshotEntries) return;
  const entries = value.map(parseLogEntry);
  if (entries.every(entry => entry !== undefined)) return entries;
}

export function parseStoredBatches(value: unknown): StoredBatch[] | undefined {
  if (!Array.isArray(value) || value.length > maxStoredBatches) return;
  const batches = [];
  for (const batch of value) {
    const item = record(batch);
    const entries = parseLogEntries(item?.entries);
    if (!date(item?.created_at) || !entries) return;
    batches.push({ created_at: item.created_at, entries });
  }
  return batches;
}
