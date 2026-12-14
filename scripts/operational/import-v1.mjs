import { spawnSync } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { loadDataset, namespace } from './validate-v1.mjs';

const provenance = 'synthetic_training';

function sqlValue(value) {
  if (value == null) return 'null';
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('Invalid SQL input value');
  return "'" + value.replaceAll("'", "''") + "'";
}

function insert(table, columns, rows) {
  if (!rows.length) return '';
  return `insert into latent_ops.${table} (${columns}) values\n${rows.map(row =>
    '(' + [namespace, ...row].map(sqlValue).join(', ') + ')').join(',\n')};`;
}

function buildImport({ source, summary, digest }, hosted = false) {
  const { manifest, engineers, engines, alerts, evidence, investigations, investigation_members, inspection_records,
    activity_events, notifications } = source;
  const policy = manifest.deadline_policy;
  const alertsById = new Map(alerts.map(row => [row.id, row]));
  const assigned = investigations.filter(row => row.status !== 'open');
  const dataset = sqlValue(namespace);
  const clauses = [
    insert('engineers', 'dataset_key, staff_id, display_name, directory_role, organization_email, extension',
      engineers.map(row => [row.id, row.name, row.role, row.email, row.extension])),
    insert('engineer_profiles', 'dataset_key, staff_id, availability, phone, photo_asset',
      engineers.map(row => [row.id, row.availability, row.phone, row.photo_url])),
    insert('engineer_qualifications', 'dataset_key, staff_id, category, dataset_kind',
      engineers.flatMap(row => row.specialties.map(category => [row.id, category, provenance]))),
    insert('engines', 'dataset_key, engine_id, operational_identity', engines.map(row => [row.id, row.operational_identity])),
    insert('benchmark_proposals', 'dataset_key, engine_id, subset, split, unit_id, source_verification',
      engines.map(({ id, simulation_link: link }) => [id, link.dataset, link.split, link.unit, link.verification])),
    insert('benchmark_mappings', 'dataset_key, engine_id, source_dataset, subset, split, unit_id, archive_sha256, verification_reference',
      summary.verifiedMappings.map(mapping => [mapping.engine, mapping.datasetId, mapping.subset, mapping.split, mapping.unit,
        mapping.archiveSha256, '71bc26f921f4b8acf6e56d121f725cb585988852:shared/engine-simulation.ts'])),
    insert('escalation_policies', 'dataset_key, policy_id, dataset_kind, high_minutes, medium_minutes, production_approved',
      [[policy.id, provenance, policy.high_minutes, policy.medium_minutes, policy.production_approved]]),
    insert('alerts', 'dataset_key, alert_id, engine_id, title, primary_category, priority, created_at, flight, policy_id, assignment_deadline',
      alerts.map(row => [row.id, row.engine_id, row.title, row.primary_category, row.priority, row.created_at, row.flight,
        row.deadline_policy, row.assignment_deadline])),
    insert('evidence_observations', 'dataset_key, evidence_id, alert_id, sensor, unit, value, example_limit, sample_kind, dataset_kind, flight',
      evidence.map(row => [row.id, row.alert_id, row.sensor, row.unit, row.value, row.limit, row.sample_kind, provenance, row.flight])),
    insert('investigations', 'dataset_key, alert_id', investigations.map(row => [row.alert_id])),
    ...assigned.map(row => `update latent_ops.investigations set status = 'in_progress', assigned_at = ${sqlValue(row.assigned_at)}
      where dataset_key = ${dataset} and alert_id = ${sqlValue(row.alert_id)};`),
    insert('investigation_members', 'dataset_key, alert_id, staff_id, role, joined_at',
      investigation_members.map(row => [row.alert_id, row.engineer_id, row.role, row.joined_at])),
    insert('inspections', 'dataset_key, alert_id, inspection_no, record_source, recorded_by, recorded_at, finding, root_cause, action, verification, return_to_service_authorized',
      inspection_records.map(row => [row.alert_id, 1, provenance, row.recorded_by, row.recorded_at, row.finding, row.root_cause,
        row.action, row.verification, row.return_to_service_authorized])),
    ...assigned.filter(row => row.status === 'closed').map(row =>
      `update latent_ops.investigations set status = 'closed', inspection_no = 1, closed_at = ${sqlValue(row.closed_at)}
      where dataset_key = ${dataset} and alert_id = ${sqlValue(row.alert_id)};`),
    insert('activity_events', 'dataset_key, event_id, alert_id, dataset_kind, origin, occurred_at, kind, actor_staff_id, subject_staff_id',
      activity_events.map(row => [row.id, row.alert_id, provenance, row.provenance, row.at, row.kind, row.actor_id, row.subject_id])),
    insert('escalation_notifications', 'dataset_key, notification_id, alert_id, recipient_staff_id, kind, deadline_at, created_at, read_at',
      notifications.map(row => [row.id, row.alert_id, row.recipient_id, row.type, alertsById.get(row.alert_id).assignment_deadline,
        row.created_at, row.read_at])),
  ];

  const datasetInsert = insert('datasets', 'key, kind, version, snapshot_at, source_digest',
    [[provenance, manifest.version, manifest.as_of, digest]]);
  if (hosted) {
    const expected = {
      engineers: summary.counts.engineers, engines: summary.counts.engines, alerts: summary.counts.alerts,
      evidence_observations: summary.counts.evidence, investigations: summary.counts.investigations,
      investigation_members: summary.counts.investigation_members, inspections: summary.counts.inspection_records,
      completion_snapshots: summary.counts.inspection_records, activity_events: summary.counts.activity_events,
      escalation_notifications: summary.counts.notifications, benchmark_mappings: summary.verifiedMappings.length,
      benchmark_proposals: summary.verifiedMappings.length + summary.unverifiedMappings.length, account_authorizations: 0,
    };
    const countQuery = entries => `jsonb_build_object(${entries.map(([table]) =>
      `${sqlValue(table)}, (select count(*) from latent_ops.${table} where dataset_key = ${dataset})`).join(',\n  ')})`;
    const counts = countQuery(Object.entries(expected));
    return `-- Owner-reviewed LATENT V1 import. Confirm Phase 4 project <dedicated-simulation-project-ref> in the SQL Editor.
-- Verified source digest: ${digest}
begin;
set local standard_conforming_strings = on;
do $latent_v1$
begin
  if not exists (select 1 from latent_ops.datasets where key = 'phase4_development' and kind = 'operational')
    or to_regprocedure('public.latent_phase4_workspace_read(text,text,boolean,text)') is null then
    raise exception 'Expected Phase 4 development namespace and reviewed workspace-read migration';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(${dataset}, 0));
  if not exists (select 1 from latent_ops.datasets where key = ${dataset}) then
    ${datasetInsert}
    ${clauses.join('\n')}
    perform set_config('latent_ops.import_status', 'imported', true);
  elsif not exists (select 1 from latent_ops.datasets where key = ${dataset}
    and kind = 'synthetic_training' and source_digest = ${sqlValue(digest)}) then
    raise exception 'The V1 namespace already contains different source bytes';
  else
    perform set_config('latent_ops.import_status', 'already_imported', true);
  end if;
  if ${counts} <> ${sqlValue(JSON.stringify(expected))}::jsonb then
    raise exception 'Stored V1 counts differ from the validated manifest';
  end if;
end;
$latent_v1$;
set constraints all immediate;
select current_setting('latent_ops.import_status') as status, ${dataset} as namespace,
  ${sqlValue(digest)} as source_digest, ${counts} as actual_counts;
commit;
`;
  }

  return String.raw`
begin;
set local standard_conforming_strings = on;
do $$
begin
  if inet_server_addr() is not null or current_database() !~ '^latent_phase4_[a-z0-9_]+$' then
    raise exception 'Seed import requires an isolated latent_phase4_* database over a Unix socket';
  end if;
end;
$$;
select pg_advisory_xact_lock(hashtextextended(${dataset}, 0)) as import_lock \gset
select not exists(select 1 from latent_ops.datasets where key = ${dataset}) as dataset_is_new \gset
\if :dataset_is_new
${datasetInsert}
${clauses.join('\n')}
commit;
\echo imported
\else
do $$
begin
  if (select source_digest from latent_ops.datasets where key = ${dataset}) is distinct from ${sqlValue(digest)} then
    raise exception 'The V1 namespace already contains different source bytes';
  end if;
end;
$$;
commit;
\echo already_imported
\endif
`;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    'dry-run': { type: 'boolean' }, 'local-socket': { type: 'string' }, port: { type: 'string', default: '5432' },
    database: { type: 'string' }, user: { type: 'string' }, 'emit-hosted-sql': { type: 'string' },
  } });
  if (positionals.length !== 1) {
    throw new Error('Usage: node scripts/operational/import-v1.mjs <extracted latent_seed directory> [--dry-run | --emit-hosted-sql output.sql | --local-socket /path --database latent_phase4_name --port 5432]');
  }
  const dataset = await loadDataset(positionals[0]);
  const { summary, digest } = dataset;
  if (values['emit-hosted-sql']) {
    if (values['dry-run'] || values['local-socket'] || values.database || values.user || values.port !== '5432'
      || !values['emit-hosted-sql'].endsWith('.sql')) throw new Error('SQL generation takes an output .sql path and no connection options');
    await writeFile(values['emit-hosted-sql'], buildImport(dataset, true), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ status: 'generated', digest, ...summary }, null, 2));
    return;
  }
  if (values['dry-run']) {
    if (values['local-socket'] || values.database || values.user) throw new Error('Dry-run takes no connection options');
    console.log(JSON.stringify({ status: 'validated', digest, ...summary }, null, 2));
    return;
  }

  const socket = values['local-socket'];
  if (!socket || !isAbsolute(socket) || !/^latent_phase4_[a-z0-9_]+$/.test(values.database ?? '')
      || !/^\d{1,5}$/.test(values.port) || Number(values.port) < 1 || Number(values.port) > 65535
      || !(await stat(socket)).isDirectory()) {
    throw new Error('Import requires an absolute local Unix socket directory, a latent_phase4_* database, and a valid port');
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')));
  const result = spawnSync('psql', ['-X', '--no-password', '-qAt', '-v', 'ON_ERROR_STOP=1',
    '--host', socket, '--port', values.port, '--dbname', values.database, '--username', values.user ?? userInfo().username],
  { input: buildImport(dataset), encoding: 'utf8', env, timeout: 60_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`PostgreSQL reported an import failure. Use an exact retry to check the transactional ledger.\n${result.stderr.trim()}`);
  const status = result.stdout.trim();
  if (status !== 'imported' && status !== 'already_imported') {
    throw new Error('PostgreSQL did not report an import outcome. Rerun the same import to check the transactional ledger.');
  }
  console.log(JSON.stringify({ status, digest, ...summary }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
