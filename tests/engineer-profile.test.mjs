import assert from 'node:assert/strict';
import test from 'node:test';
import { applyInvestigationCommand, unassignedInvestigation } from '../src/alert-investigation/model.ts';
import { previewEngineers } from '../src/alert-investigation/fixtures.ts';
import { alerts } from '../src/fleet.ts';
import { buildArchive } from '../src/investigation-archive/records.ts';
import { activeResponsibilities, completedExperience, profileActivity, profileArchiveLink, resolveProfileArchiveScope } from '../src/engineer-profile/experience.ts';
import { parseWorkPhone } from '../shared/work-phone.ts';
import { canEditProfile, colleagueProfileLink, hasPhotoSignature, photoSizeLimit, profileRoute, resolveProfileView, reviewProfileRoute, validateContact, validatePhoto } from '../src/engineer-profile/model.ts';

const [sarah, ahmad, maya] = previewEngineers;
const [egt] = alerts;
const date = '2026-12-05T08:30:00.000Z';
function command(record, change, actor = sarah, at = date) {
  const result = applyInvestigationCommand(record, actor, previewEngineers, change, at);
  assert.ok('record' in result, result.error);
  return result.record;
}
const start = () => command(unassignedInvestigation, { kind: 'status', target: 1 });
const close = record => command(record, { kind: 'status', target: 2, outcome: 'Unsure' });

test('profile uses typed organization identity only when explicitly supplied', () => {
  assert.deepEqual(resolveProfileView(profileRoute), { kind: 'unavailable' });
  assert.deepEqual(resolveProfileView(profileRoute, { id: 'verified-engineer', name: 'Unverified' }), { kind: 'unavailable' });
  const identity = { source: 'verified-organization', id: 'org-9', name: 'Verified Engineer', initials: 'VE', qualifications: ['Verified scope'] };
  const view = resolveProfileView(profileRoute, identity);
  assert.deepEqual(view, { kind: 'verified', identity });
  assert.equal(canEditProfile(view), false);
});

test('only the illustrative self-profile is editable and permitted colleague views disclose public roster fields', () => {
  assert.equal(canEditProfile(resolveProfileView(reviewProfileRoute)), true);
  for (const engineer of [sarah, ahmad, maya]) {
    const colleague = resolveProfileView(colleagueProfileLink(engineer.id));
    assert.deepEqual(colleague, { kind: 'colleague', identity: { id: engineer.id, name: engineer.name, initials: engineer.initials } });
    assert.equal(canEditProfile(colleague), false);
  }
  for (const id of ['viewer', 'unknown']) assert.deepEqual(resolveProfileView(colleagueProfileLink(id)), { kind: 'unavailable' });
});

test('validates optional work contact updates and checks supported image metadata and signatures', () => {
  for (const phone of ['', ' +966 50 123 4567 ', '+1 (212) 555-0101', '+44 20 7946 0018']) assert.equal(validateContact(phone), undefined);
  for (const phone of ['12345', '1234567', '+1111111111', '+1234567890', '555-call-now', '555-1234 x12', '++5551234', '+1234567890123456', '+85677373937938', '+999123456789', '+966 50 123 456', '+1 (555) 123-4567', '+44 020 7946 0018']) assert.match(validateContact(phone), /valid number/);
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) assert.equal(validatePhoto({ type, size: photoSizeLimit }), undefined);
  assert.match(validatePhoto({ type: 'image/svg+xml', size: 30 }), /JPEG, PNG, or WebP/);
  for (const size of [0, photoSizeLimit + 1]) assert.match(validatePhoto({ type: 'image/png', size }), /2 MB/);
  assert.equal(hasPhotoSignature('image/jpeg', Uint8Array.from([255, 216, 255])), true);
  assert.equal(hasPhotoSignature('image/png', Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  assert.equal(hasPhotoSignature('image/webp', new TextEncoder().encode('RIFF0000WEBP')), true);
  assert.equal(hasPhotoSignature('image/png', new TextEncoder().encode('renamed-file')), false);
});

test('profile phone parsing validates full numbering plans and preserves significant zeros', () => {
  for (const [input, country, expected] of [
    ['0501234567', 'SA', '+966501234567'],
    ['٠٥٠١٢٣٤٥٦٧', 'SA', '+966501234567'],
    ['۰۵۰۱۲۳۴۵۶۷', 'SA', '+966501234567'],
    ['0112345678', 'SA', '+966112345678'],
    ['+1 (212) 555-0101', undefined, '+12125550101'],
    ['0044 20 7946 0018', undefined, '+442079460018'],
    ['02 1234 5678', 'IT', '+390212345678'],
  ]) assert.equal(parseWorkPhone(input, country)?.number, expected);
  for (const [input, country] of [
    ['+85677373937938'], ['+999123456789'], ['+96650123456'], ['+966966501234567'],
    ['966501234567', 'SA'], ['+9660501234567'], ['0501234567'], ['+44 020 7946 0018'],
    ['call +1 212 555 0101'], ['+1 212 555 0101 x2'], ['++12125550101'], ['1 212 555 0101', 'CA'],
  ]) assert.equal(parseWorkPhone(input, country), undefined);
});

test('responsibilities follow start, membership change, lead transfer and completion', () => {
  const roles = record => [sarah, ahmad, maya].map(person => activeResponsibilities({ 'ALT-001': record }, person.id).map(item => item.role));
  assert.deepEqual(roles(unassignedInvestigation), [[], [], []]);
  const started = start();
  assert.deepEqual(roles(started), [['Lead'], [], []]);
  const assisted = command(started, { kind: 'add', engineerId: ahmad.id });
  assert.deepEqual(roles(assisted), [['Lead'], ['Collaborator'], []]);
  const transferred = command(assisted, { kind: 'reassign', engineerId: ahmad.id });
  assert.deepEqual(roles(transferred), [['Collaborator'], ['Lead'], []]);
  const removed = command(transferred, { kind: 'remove', engineerId: sarah.id }, ahmad);
  assert.deepEqual(roles(removed), [[], ['Lead'], []]);
  const resolved = command(removed, { kind: 'status', target: 2, outcome: 'Unsure' }, ahmad);
  assert.deepEqual(roles(resolved), [[], [], []]);
});

test('counts unique completions once using primary alert type and recorded participation at completion', () => {
  assert.deepEqual(completedExperience(buildArchive({}), sarah.id), []);
  const completed = close(command(start(), { kind: 'add', engineerId: ahmad.id }));
  const reopened = command(completed, { kind: 'status', target: 1 });
  const removed = command(reopened, { kind: 'remove', engineerId: ahmad.id });
  const resolvedAgain = close(removed);
  const reset = command(resolvedAgain, { kind: 'status', target: 0 });
  const records = buildArchive({ 'ALT-001': reset, 'ALT-002': close(start()) });
  const self = completedExperience(records, sarah.id);
  assert.deepEqual(self.map(({ record, category }) => [record.id, category]), [['review-ALT-001-6', 'thermal'], ['review-ALT-002-2', 'vibration']]);
  assert.deepEqual(self[0].record.symptoms, ['egt', 'vibration']);
  assert.deepEqual(completedExperience(records, ahmad.id).map(entry => entry.record.id), ['review-ALT-001-3']);
  assert.deepEqual(completedExperience([{ ...self[0].record, alertType: undefined }], sarah.id).map(entry => entry.category), ['unclassified']);
});

test('profile archive scope preserves the selected category, engineer and profile return route', () => {
  const query = new URLSearchParams(profileArchiveLink(egt, sarah.id, true, 'thermal').split('?')[1]);
  assert.deepEqual([...query], [['engineer', 'sarah'], ['profile', 'review'], ['category', 'thermal']]);
  assert.equal(resolveProfileArchiveScope(query).returnHref, reviewProfileRoute);
  assert.equal(resolveProfileArchiveScope(query).category.label, 'Thermal');
  assert.equal(resolveProfileArchiveScope(new URLSearchParams('engineer=ahmad&profile=review')).returnHref, colleagueProfileLink(ahmad.id));
  assert.equal(resolveProfileArchiveScope(new URLSearchParams('engineer=viewer')), undefined);
});

test('recent activity uses actual event timestamps, includes former team members and links to exact completion snapshots', () => {
  const joinedAt = '2026-12-05T09:00:00.000Z';
  const closedAt = '2026-12-05T10:00:00.000Z';
  const shared = command(start(), { kind: 'add', engineerId: ahmad.id }, sarah, joinedAt);
  const inspected = command(shared, { kind: 'outcome', outcome: 'Unsure' }, sarah, closedAt);
  const done = command(inspected, { kind: 'status', target: 2 }, sarah, closedAt);
  const investigations = { 'ALT-001': done };
  assert.deepEqual(profileActivity(investigations, ahmad.id).map(({ label, at, href }) => [label, at, href]), [
    ['Investigation completed', closedAt, '#alert-history/ALT-001?case=review-ALT-001-4&view=full'],
    ['Recorded inspection outcome · Unsure', closedAt, '#alert-details/ALT-001'],
    ['Joined investigation team', joinedAt, '#alert-details/ALT-001'],
  ]);
  assert.deepEqual(profileActivity(investigations, maya.id), []);
});
