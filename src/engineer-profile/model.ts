import { invalidWorkPhone, parseWorkPhone } from '../../shared/work-phone.ts';
import { previewEngineers } from '../alert-investigation/fixtures.ts';
import type { OperationalProfile } from '../../shared/identity-contract.ts';

export const profileRoute = '#engineer-profile';
export const reviewProfileRoute = '#engineer-profile/review';
export const reviewEngineerId = previewEngineers[0].id;
export const colleagueProfileLink = (id: string) => `${reviewProfileRoute}/${encodeURIComponent(id)}`;

export const availabilityLabels = { available: 'Available', busy: 'Busy', unavailable: 'Unavailable' } as const;
export type Availability = keyof typeof availabilityLabels;

type EngineerIdentity = {
  id: string;
  name: string;
  initials: string;
  jobTitle?: string;
  employeeId?: string;
  specialization?: string;
  qualifications?: readonly string[];
  email?: string;
  phone?: string;
  extension?: string;
  availability?: Availability;
  photoUrl?: string;
};

export type VerifiedEngineerIdentity = EngineerIdentity & { source: 'verified-organization'; role: OperationalProfile['role'] };

export type ProfileView =
  | { kind: 'unavailable' }
  | { kind: 'verified'; identity: VerifiedEngineerIdentity }
  | { kind: 'review' | 'colleague'; identity: EngineerIdentity };

export type ReviewProfileSettings = { availability: Availability; contact?: string; photo?: File };
export const initialProfileSettings: ReviewProfileSettings = { availability: 'available' };

export function resolveProfileView(hash: string, verifiedIdentity?: VerifiedEngineerIdentity): ProfileView {
  if (hash === reviewProfileRoute) {
    const engineer = previewEngineers[0];
    return { kind: 'review', identity: {
      id: engineer.id, name: engineer.name, initials: engineer.initials,
      jobTitle: 'Engine Maintenance Engineer', employeeId: 'STF-001', specialization: 'Engine systems',
      email: 'sarah@example.com', phone: '+966 5X XXX XXXX', extension: '2041',
    } };
  }
  if (hash.startsWith(`${reviewProfileRoute}/`)) {
    const colleague = previewEngineers.find(engineer => engineer.eligible && colleagueProfileLink(engineer.id) === hash);
    if (!colleague) return { kind: 'unavailable' };
    return { kind: 'colleague', identity: { id: colleague.id, name: colleague.name, initials: colleague.initials } };
  }
  return hash === profileRoute && verifiedIdentity?.source === 'verified-organization'
    ? { kind: 'verified', identity: verifiedIdentity } : { kind: 'unavailable' };
}

export function canEditProfile(view: ProfileView) {
  return view.kind === 'review' && view.identity.id === reviewEngineerId;
}

export function verifiedProfile(profile: OperationalProfile, persona?: { name: string; photoUrl: string }): VerifiedEngineerIdentity {
  const { staffId, role, organizationEmail, workPhone, availability, extension, jobTitle, specialization, qualifications } = profile;
  const name = persona?.name ?? profile.name;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
  return { id: staffId, source: 'verified-organization', role, employeeId: staffId, name, initials, qualifications, photoUrl: persona?.photoUrl,
    email: organizationEmail ?? undefined, phone: workPhone ?? undefined, availability: availability ?? undefined,
    extension: extension ?? undefined, jobTitle: jobTitle ?? undefined, specialization: specialization ?? undefined };
}

export const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const photoSizeLimit = 2 * 1024 * 1024;

export function validatePhoto(file: Pick<File, 'size' | 'type'>) {
  if (!photoTypes.includes(file.type)) return 'Choose a JPEG, PNG, or WebP photo.';
  if (file.size === 0 || file.size > photoSizeLimit) return 'Choose an image no larger than 2 MB.';
}

export function hasPhotoSignature(type: string, bytes: Uint8Array) {
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  if (type === 'image/webp') return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  return false;
}

export function validateContact(value: string) {
  const text = value.trim();
  if (!text) return;
  if (!parseWorkPhone(text)) return invalidWorkPhone;
}
