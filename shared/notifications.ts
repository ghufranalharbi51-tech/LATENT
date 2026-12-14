import { record } from './decision-contract.ts';
import { recordIdPattern } from './operational-contract.ts';

export const notificationsPath = '/api/investigation-notifications';
export const notificationIdPattern = /^(event|escalation)-[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const notificationDescriptions = {
  ownership_assigned: 'Lead assigned',
  lead_transferred: 'Investigation lead changed',
  collaborator_added: 'Collaborator added',
  collaborator_removed: 'Collaborator removed',
  case_closed: 'Investigation closed',
  case_reopened: 'Investigation reopened',
  assignment_escalation: 'Assignment deadline passed',
  access_ended: 'Your access to an investigation changed',
};

type NotificationKind = keyof typeof notificationDescriptions;
export type InvestigationNotification = {
  id: string;
  kind: NotificationKind;
  createdAt: string;
  readAt: string | null;
  alertId: string | null;
  title: string | null;
  actorName: string | null;
  deadlineAt: string | null;
  syntheticTest: boolean;
};
export type NotificationFeed = { unread: number; items: InvestigationNotification[] };

export const isNotificationTime = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

function readNotification(value: unknown): InvestigationNotification | undefined {
  const item = record(value);
  if (!item) return;
  const { id, kind, createdAt, readAt, alertId, title, actorName, deadlineAt, syntheticTest } = item;
  if (typeof id !== 'string' || !notificationIdPattern.test(id)
    || typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(notificationDescriptions, kind)
    || !isNotificationTime(createdAt) || !(readAt === null || isNotificationTime(readAt))
    || !(alertId === null || (typeof alertId === 'string' && recordIdPattern.test(alertId)))
    || !(title === null || typeof title === 'string') || !(actorName === null || typeof actorName === 'string')
    || !(deadlineAt === null || isNotificationTime(deadlineAt))
    || typeof syntheticTest !== 'boolean') return;
  if (kind === 'access_ended' ? (alertId !== null || title !== null || actorName !== null || deadlineAt !== null)
    : (!alertId || !title || (kind === 'assignment_escalation') !== (deadlineAt !== null))) return;
  return { id, kind: kind as NotificationKind, createdAt, readAt, alertId, title, actorName, deadlineAt, syntheticTest };
}

export function readNotificationFeed(value: unknown): NotificationFeed | undefined {
  const feed = record(value);
  if (!feed || typeof feed.unread !== 'number' || !Number.isSafeInteger(feed.unread) || feed.unread < 0
    || !Array.isArray(feed.items) || feed.items.length > 40) return;
  const items = [];
  for (const raw of feed.items) {
    const item = readNotification(raw);
    if (!item) return;
    items.push(item);
  }
  if (items.filter(item => item.readAt === null).length > feed.unread) return;
  return { unread: feed.unread, items };
}
