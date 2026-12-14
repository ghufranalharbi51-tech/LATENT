import assert from 'node:assert/strict';
import test from 'node:test';
import { applyInvestigationCommand, unassignedInvestigation } from '../src/alert-investigation/model.ts';
import { previewEngineers } from '../src/alert-investigation/fixtures.ts';
import { alerts } from '../src/fleet.ts';
import { describeMatch, emptyFilters, findArchiveCases, matchArchiveCase } from '../src/investigation-archive/archive.ts';
import { archiveContext, buildArchive } from '../src/investigation-archive/records.ts';

const [source, vibrationAlert] = alerts;
const [sarah, ahmad] = previewEngineers;
const action = (record, kind, at = '2026-12-04T09:00:00.000Z') =>
  applyInvestigationCommand(record, sarah, previewEngineers, kind, at).record;
const search = (records, query, filters = {}) => findArchiveCases(records, { ...emptyFilters, query, ...filters }, 'newest');
const ids = entries => entries.map(entry => entry.record.id);

test('builds the archive from existing alert and historical evidence without adding findings or repairs', () => {
  const records = buildArchive({});
  assert.deepEqual(ids(search(records, '')), ['alert-ALT-001', 'history-ALT-002', 'history-ALT-003']);
  const first = records.find(record => record.alertId === 'ALT-001');
  const historical = records.find(record => record.alertId === 'ALT-002');
  assert.equal(first.source.kind, 'training-alert');
  assert.deepEqual(first.observations.map(sample => [sample.flight, sample.reading, sample.approximate]),
    [[115, 640, true], [120, 708, undefined], [120, 4.8, undefined]]);
  assert.equal(historical.source.kind, 'illustrative-history');
  assert.equal(historical.inspectionOutcome, 'Confirmed fault');
  assert.equal(historical.status, 'unrecorded');
  assert.deepEqual(historical.participants.map(person => person.name), ['Engineer A']);
  assert.equal(historical.leadId, undefined);
  for (const record of records) {
    assert.equal(record.confirmedCause, undefined);
    assert.equal(record.maintenanceAction, undefined);
    assert.equal(record.verification, undefined);
  }
});

test('searches identifiers, symptoms, findings, maintenance actions and participant names', () => {
  const records = buildArchive({});
  assert.deepEqual(ids(search(records, 'alt-001 eGt')), ['alert-ALT-001']);
  assert.deepEqual(ids(search(records, 'eng-002 Engineer A confirmed fault')), ['history-ALT-002']);
  assert.deepEqual(ids(search(records, 'vibration')), ['alert-ALT-001', 'history-ALT-002']);
  assert.deepEqual(ids(search(records, 'tested sensor')), []);
  const documented = [{ ...records[0], documentedFinding: 'Seating checked', maintenanceAction: 'Reference action verified by reviewer' }];
  assert.deepEqual(ids(search(documented, 'seating reference action')), [records[0].id]);
});

test('combines engine, alert type, status and inclusive dates', () => {
  const records = buildArchive({});
  assert.deepEqual(ids(search(records, '', { engine: 'ENG-002', type: 'vibration', status: 'unrecorded', from: '2026-11-01', to: '2026-11-01' })), ['history-ALT-002']);
  assert.deepEqual(ids(search(records, '', { engine: 'ENG-002', type: 'egt' })), []);
  assert.deepEqual(ids(search(records, '', { to: '2026-10-29' })), ['history-ALT-003']);
});

test('sorts by recorded date with stable tie-breaking', () => {
  const records = buildArchive({});
  assert.deepEqual(ids(findArchiveCases(records, emptyFilters, 'oldest')), ['history-ALT-003', 'history-ALT-002', 'alert-ALT-001']);
  const tie = [{ ...records[0], id: 'case-z' }, { ...records[0], id: 'case-a' }];
  assert.deepEqual(ids(findArchiveCases(tie, emptyFilters, 'newest')), ['case-a', 'case-z']);
});

test('matches documented symptoms, excludes the originating case and refuses engine-only matches', () => {
  const records = buildArchive({});
  const entries = findArchiveCases(records, emptyFilters, 'relevance', archiveContext(source));
  assert.deepEqual(ids(entries), ['history-ALT-002']);
  assert.equal(describeMatch(entries[0].match), 'Matching vibration symptom');
  assert.deepEqual(findArchiveCases(records, emptyFilters, 'relevance', archiveContext(vibrationAlert)), []);
  const legacy = records[0];
  assert.equal(matchArchiveCase({ ...legacy, alertId: 'ALT-001' }, archiveContext(source)), undefined);
  assert.equal(matchArchiveCase({ ...legacy, engineId: 'ENG-001', symptoms: [] }, archiveContext(source)), undefined);
});

test('ranks shared symptom categories before same engine, followed by date and ID', () => {
  const [legacy] = buildArchive({});
  const records = [
    { ...legacy, id: 'same-engine', engineId: 'ENG-001', date: '2026-11-01' },
    { ...legacy, id: 'newer-single', date: '2026-11-24' },
    { ...legacy, id: 'both-symptoms', date: '2026-10-24', symptoms: ['egt', 'vibration'] },
  ];
  const ranked = findArchiveCases(records, emptyFilters, 'relevance', archiveContext(source));
  assert.deepEqual(ids(ranked), ['both-symptoms', 'same-engine', 'newer-single']);
  assert.equal(describeMatch(ranked[1].match), 'Same engine · Matching vibration symptom');
  assert.equal(describeMatch(ranked[0].match), 'Matching EGT exceedance and vibration symptoms');
});

test('projects review completions from the source events and keeps each outcome and team after reopen and reset', () => {
  const started = action(unassignedInvestigation, { kind: 'status', target: 1 });
  const assigned = action(started, { kind: 'add', engineerId: ahmad.id });
  const completed = action(assigned, { kind: 'status', target: 2, outcome: 'Unsure' });
  const reworked = action(action(completed, { kind: 'status', target: 1 }), { kind: 'remove', engineerId: ahmad.id });
  const closedAgain = action(reworked, { kind: 'status', target: 2, outcome: 'False alarm' }, '2026-12-04T10:00:00.000Z');
  const reset = action(closedAgain, { kind: 'status', target: 0 });
  const records = buildArchive({ 'ALT-001': reset });
  const archived = search(records, 'ALT-001', { status: 'resolved' }).map(entry => entry.record);
  assert.deepEqual(archived.map(record => record.inspectionOutcome), ['False alarm', 'Unsure']);
  assert.deepEqual(archived.map(record => record.participants.map(person => person.id)), [[sarah.id], [sarah.id, ahmad.id]]);
  assert.equal(archived[1].leadId, sarah.id);
  assert.deepEqual(archived[1].activity.map(event => event.action), ['In progress', 'Collaborator added · Eng. Ahmad', 'Closed']);
  assert.equal(archived[1].source.recordedAt, '2026-11-02');
  assert.deepEqual(ids(search(records, 'Eng. Ahmad')), [archived[1].id]);
  assert.deepEqual(ids(search(records, 'ALT-001', { status: 'open' })), ['alert-ALT-001']);
});
