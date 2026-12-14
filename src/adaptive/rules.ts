export const pageNames = {
  login: 'Login',
  dashboard: 'Dashboard',
  'engine-details': 'Engine Details',
  'alert-details': 'Alert Details',
  'alert-history': 'Alert History',
  'alert-evidence': 'Historical sensor evidence',
  'decision-assistant': 'Maintenance Decision Assistant',
  'engineer-profile': 'Engineer Profile',
  'ux-monitoring': 'UX Monitoring',
} as const;

export type AdaptivePage = keyof typeof pageNames;
export type EventCategory = 'Validation' | 'Submission' | 'Unavailable action' | 'Repeated control' | 'Navigation' | 'Accessibility' | 'Hesitation';

export const rules = {
  'login-required': {
    category: 'Validation', count: 2, windowMs: 60_000,
    observed: 'Two sign-in attempts with required fields missing within 60 seconds.',
    title: 'Check the required sign-in fields',
    guidance: 'Complete the highlighted fields. The guidance beside each field describes what to enter.',
  },
  'login-invalid': {
    category: 'Submission', count: 2, windowMs: 60_000,
    observed: 'Two unsuccessful evaluator sign-in submissions within 60 seconds.',
    title: 'Check your sign-in details',
    guidance: 'Use the email and password provided by your study organizer.',
  },
  'proposal-required': {
    category: 'Validation', count: 2, windowMs: 60_000,
    observed: 'Two analysis submissions with an empty proposal within 60 seconds.',
    title: 'Describe the action you want to review',
    guidance: 'Name the component and what you want to verify. For example, describe inspecting a sensor connector to check its connection.',
  },
  'proposal-invalid': {
    category: 'Validation', count: 2, windowMs: 60_000,
    observed: 'Two maintenance proposals needed correction within 60 seconds.',
    title: 'Describe a specific maintenance action',
    guidance: 'Name the engine component or reading and describe what you want to check.',
  },
  'review-rating': {
    category: 'Unavailable action', count: 2, windowMs: 60_000,
    observed: 'Two attempts to submit a review without a rating within 60 seconds.',
    title: 'Choose a usefulness rating first',
    guidance: 'Select Actionable, Partially useful, or Not useful. The reason is optional.',
  },
  'sensor-evidence': {
    category: 'Unavailable action', count: 2, windowMs: 60_000,
    observed: 'Two visits within 60 seconds to the same historical case with unavailable sensor evidence.',
    title: 'This case has no sensor samples',
    guidance: 'EGT and vibration trends are unavailable. Open the case record to review the recorded outcome.',
  },
  'notifications-toggle': {
    category: 'Repeated control', count: 6, windowMs: 12_000,
    observed: 'The notification button was activated six times within 12 seconds on this page.',
    title: 'Open an alert from Notifications',
    guidance: 'Select a notification to go to its Alert Details. Press Escape or use the close button to close the list.',
  },
} as const;

export type Signal = keyof typeof rules;
export type NoticeKind = Signal | DwellSignal | 'navigation';

export const cooldownMs = 60_000;
export const navigationWindowMs = 30_000;
export const navigationMoves = 4;

export const dwellRules = {
  'evaluator-email-hesitation': {
    page: 'login', field: 'evaluator email', delayMs: 12_000,
    title: 'Need help signing in?',
    guidance: 'Use the email address provided by your study organizer.',
  },
  'proposal-hesitation': {
    page: 'decision-assistant', field: 'maintenance proposal', delayMs: 20_000,
    title: 'Need a starting point?',
    guidance: 'Name the component and what you want to check. Try example fills in a fictional proposal you can edit.',
  },
} as const;

export type DwellSignal = keyof typeof dwellRules;

export const contrastErrorThreshold = 5;
export const contrastErrorWindowMs = 60_000;
export const contrastErrorTasks = {
  login: 'failed sign-in attempts',
  'decision-assistant': 'proposal validation errors',
} as const;
export type ContrastErrorPage = keyof typeof contrastErrorTasks;
