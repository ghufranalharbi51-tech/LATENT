import { record } from './decision-contract.ts';

export const profilePath = '/api/engineer-profile';
export const profileContextHeader = 'x-latent-profile-context';
export const operationalCasePath = '/api/operational-case';
export const organizationRoles = ['engineer', 'supervisor', 'reviewer'] as const;
export const availabilityValues = ['available', 'busy', 'unavailable'] as const;
export type OrganizationRole = typeof organizationRoles[number];
export type ProfileAvailability = typeof availabilityValues[number];

export type OperationalProfile = {
  datasetKey: string;
  staffId: string;
  name: string;
  role: OrganizationRole;
  organizationEmail: string | null;
  workPhone: string | null;
  availability: ProfileAvailability | null;
  extension: string | null;
  jobTitle: string | null;
  specialization: string | null;
  qualifications: string[];
};

export type IdentityState = { status: 'authorized'; profile: OperationalProfile }
  | { status: 'unlinked' | 'unauthorized' | 'disabled' | 'unavailable' };
export type ProfileUpdate = { workPhone?: string | null; availability?: ProfileAvailability };
export type OperationalCaseAccess = { alertId: string; caseRole: 'lead' | 'collaborator' | null };

export function profileContext(profile: OperationalProfile) {
  return [profile.datasetKey, profile.staffId].map(encodeURIComponent).join('/');
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function optionalText(value: unknown): value is string | null {
  return value === null || nonempty(value);
}
export function isAvailability(value: unknown): value is ProfileAvailability {
  return availabilityValues.some(status => status === value);
}
export function readIdentity(value: unknown): IdentityState | undefined {
  const data = record(value);
  if (!data) return;
  const { status } = data;
  if (status === 'unlinked' || status === 'unauthorized' || status === 'disabled' || status === 'unavailable') return { status };
  if (status !== 'authorized') return;
  const profile = record(data.profile);
  if (!profile) return;
  const { datasetKey, staffId, name, role, organizationEmail, workPhone, availability, extension, jobTitle, specialization, qualifications } = profile;
  const verifiedRole = organizationRoles.find(candidate => candidate === role);
  if (!nonempty(datasetKey) || !nonempty(staffId) || !nonempty(name) || !verifiedRole || !optionalText(organizationEmail)
    || !optionalText(workPhone) || (availability !== null && !isAvailability(availability)) || !optionalText(extension)
    || !optionalText(jobTitle) || !optionalText(specialization) || !Array.isArray(qualifications) || !qualifications.every(nonempty)) return;
  return { status, profile: {
    datasetKey, staffId, name, role: verifiedRole, organizationEmail, workPhone, availability, extension, jobTitle, specialization, qualifications,
  } };
}
