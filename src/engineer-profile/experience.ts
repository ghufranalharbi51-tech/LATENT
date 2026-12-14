import { previewEngineers } from '../alert-investigation/fixtures.ts';
import { alertDetailsLink, historyLink } from '../detailRoutes.ts';
import { alerts, type AlertEngine } from '../fleet.ts';
import type { ArchiveRecord } from '../investigation-archive/archive.ts';
import { archiveCompletionId, type ReviewInvestigations } from '../investigation-archive/records.ts';
import { colleagueProfileLink, reviewEngineerId, reviewProfileRoute } from './model.ts';

export const experienceCategories = [
  { id: 'thermal', label: 'Thermal', color: '#94e0d7' },
  { id: 'vibration', label: 'Vibration', color: '#79aecd' },
  { id: 'pressure', label: 'Pressure', color: '#dab98e' },
  { id: 'other', label: 'Other', color: '#9ba8b8' },
  { id: 'unclassified', label: 'Category unavailable', color: '#8e89ae' },
] as const;
export type ExperienceCategory = (typeof experienceCategories)[number]['id'];

function primaryCategory(record: ArchiveRecord): ExperienceCategory {
  return record.alertType === 'egt' ? 'thermal' : record.alertType === 'vibration' ? 'vibration' : record.alertType === 'pressure' ? 'pressure' : record.alertType === 'performance' ? 'other' : 'unclassified';
}

export function completedExperience(records: readonly ArchiveRecord[], engineerId: string) {
  const unique = new Map<string, ArchiveRecord>();
  for (const record of records) {
    if (record.status !== 'resolved' || !record.participants.some(person => person.id === engineerId)) continue;
    const key = record.source.recordId;
    const previous = unique.get(key);
    if (!previous || (record.completedAt ?? record.date) >= (previous.completedAt ?? previous.date)) unique.set(key, record);
  }
  return Array.from(unique.values(), record => ({ record, category: primaryCategory(record) }));
}

export function profileArchiveLink(context: AlertEngine | undefined, engineerId: string, ownProfile: boolean, category?: ExperienceCategory) {
  const query = new URLSearchParams({ engineer: engineerId });
  if (ownProfile && engineerId === reviewEngineerId) query.set('profile', 'review');
  if (category) query.set('category', category);
  return `${historyLink(context)}?${query}`;
}

export function resolveProfileArchiveScope(query: URLSearchParams) {
  const engineer = previewEngineers.find(person => person.eligible && person.id === query.get('engineer'));
  if (!engineer) return;
  const category = experienceCategories.find(entry => entry.id === query.get('category'));
  const returnHref = engineer.id === reviewEngineerId && query.get('profile') === 'review'
    ? reviewProfileRoute : colleagueProfileLink(engineer.id);
  return { engineer, category, returnHref };
}

function roleFor(state: { leadId?: string; collaboratorIds: readonly string[] } | undefined, id: string) {
  if (state?.leadId === id) return 'Lead';
  if (state?.collaboratorIds.includes(id)) return 'Collaborator';
}

export function activeResponsibilities(investigations: ReviewInvestigations, engineerId: string) {
  return alerts.flatMap(item => {
    const state = investigations[item.alert.id];
    const role = roleFor(state, engineerId);
    return state?.status === 1 && role ? [{ item, role, status: state.status }] : [];
  });
}

export function profileActivity(investigations: ReviewInvestigations, engineerId: string) {
  return alerts.flatMap(item => {
    const events = investigations[item.alert.id]?.events ?? [];
    return events.flatMap(({ at, actorId, command, state }, index) => {
      const previous = events[index - 1]?.state;
      const previousRole = roleFor(previous, engineerId);
      const role = roleFor(state, engineerId);
      if (!role && !previousRole && actorId !== engineerId) return [];

      let label: string;
      let href = alertDetailsLink(item);
      if (command.kind === 'status') {
        if (command.target === 2) {
          label = 'Investigation completed';
          href = `${historyLink(item)}?${new URLSearchParams({ case: archiveCompletionId(item.alert.id, index), view: 'full' })}`;
        } else if (command.target === 0) label = 'Investigation reopened for assignment';
        else if (previous?.status === 2) label = 'Investigation reopened';
        else label = 'Assigned as lead engineer';
      } else if (command.kind === 'outcome') {
        label = `Recorded inspection outcome · ${command.outcome}`;
      } else if (command.kind === 'reassign') {
        label = command.engineerId === engineerId ? 'Assigned as lead engineer' : 'Investigation lead transferred';
      } else {
        const subject = command.engineerId === engineerId;
        label = command.kind === 'add' ? (subject ? 'Joined investigation team' : 'Collaborator added')
          : (subject ? 'Removed from investigation team' : 'Collaborator removed');
      }
      return [{ id: `${item.alert.id}-${index}`, alertId: item.alert.id, at, label, href, sequence: index }];
    });
  }).sort((a, b) => b.at.localeCompare(a.at) || a.alertId.localeCompare(b.alertId) || b.sequence - a.sequence);
}
