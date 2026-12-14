export const handlingStatuses = ['Not started', 'In progress', 'Closed'] as const;
export type HandlingStatus = 0 | 1 | 2;

const transitions = {
  start: { target: 1, action: 'Start review', confirm: 'Confirm review start', description: 'Move this alert into review so you can investigate the available evidence.' },
  resolve: { target: 2, action: 'Close investigation', confirm: 'Confirm closure', description: 'Record this review as complete in the current prototype session.' },
  reopen: { target: 1, action: 'Reopen review', confirm: 'Confirm reopening', description: 'Return this alert to the in-progress queue for another review.' },
  reset: { target: 0, action: 'Reset to not started', confirm: 'Confirm reset', description: 'Clear the handling progress for this alert in the current prototype session.' },
} as const;

export function handlingActions(status: HandlingStatus) {
  if (status === 0) return [transitions.start];
  return [status === 1 ? transitions.resolve : transitions.reopen, transitions.reset];
}
