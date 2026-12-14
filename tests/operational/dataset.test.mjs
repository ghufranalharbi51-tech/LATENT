import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import test from 'node:test';
import { loadDataset, validateDataset } from '../../scripts/operational/validate-v1.mjs';

const directory = process.env.LATENT_V1_DIR;
assert.ok(directory, 'LATENT_V1_DIR must point to the extracted owner-supplied latent_seed directory');
const dataset = await loadDataset(directory);
const importer = fileURLToPath(new URL('../../scripts/operational/import-v1.mjs', import.meta.url));

test('validates the supplied counts and separates verified mappings from proposals', () => {
  assert.deepEqual(dataset.summary.counts, {
    engineers: 8, engines: 6, alerts: 48, evidence: 50, investigations: 48, investigation_members: 57,
    inspection_records: 37, activity_events: 181, notifications: 2,
  });
  assert.deepEqual(dataset.summary.countsByStatus, { open: 5, in_progress: 6, closed: 37 });
  assert.deepEqual(dataset.summary.verifiedMappings.map(({engine, unit}) => [engine, unit]),
    [['ENG-001', 1], ['ENG-002', 2], ['ENG-003', 3]]);
  assert.deepEqual(dataset.summary.unverifiedMappings.map(({engine, proposedUnit}) => [engine, proposedUnit]),
    [['ENG-004', 4], ['ENG-005', 5], ['ENG-006', 6]]);
  assert.deepEqual(dataset.source.evidence.filter(entry => entry.alert_id === 'ALT-001').map(row => [row.flight, row.sensor, row.value]),
    [[120, 'EGT', 708], [120, 'VIB', 4.8], [115, 'EGT', 640]]);
});

for (const [label, change, reason] of [
  ['dangling alert references', source => { source.evidence[0].alert_id = 'ALT-099'; }, /evidence: unknown alert/],
  ['dangling engine references', source => { source.alerts[0].engine_id = 'ENG-099'; }, /invalid engine link/],
  ['duplicate membership', source => { source.investigation_members[1] = source.investigation_members[0]; }, /duplicate record identifier/],
  ['faulty sensor units or comparisons', source => { source.evidence[0].comparison = 'below'; }, /incompatible evidence/],
  ['fabricated record provenance', source => { source.evidence[0].provenance = 'operational'; }, /provenance/],
  ['divergent status', source => { source.investigations[0].status = 'closed'; }, /divergent case status/],
  ['invalid lead', source => { source.investigations[1].lead_id = 'STF-099'; }, /invalid lead/],
  ['unknown inspection finding', source => { source.inspection_records[0].finding = 'return_to_service'; }, /finding/],
  ['invalid collaborator audit subject', source => { source.activity_events.find(row => row.subject_id).subject_id = 'STF-099'; }, /inconsistent activity/],
]) {
  test(`rejects ${label}`, () => {
    const copy = structuredClone(dataset.source);
    change(copy);
    assert.throws(() => validateDataset(copy), reason);
  });
}

test('rejects modified source bytes even when record values still validate', async () => {
  const copy = await mkdtemp(join(tmpdir(), 'latent-v1-verify-'));
  try {
    await cp(directory, copy, { recursive: true });
    const filename = join(copy, 'alerts.json');
    await writeFile(filename, (await readFile(filename, 'utf8')) + '\n');
    await assert.rejects(loadDataset(copy), /does not match the supplied V1 package: alerts.json/);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
});

test('the importer dry-run validates without opening a connection', () => {
  const result = spawnSync(process.execPath, [importer, directory, '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, PGHOST: 'unusable.invalid', PGPORT: '1' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, 'validated');
});
