import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const socket = process.env.LATENT_PG_SOCKET;
const port = process.env.LATENT_PG_PORT ?? '5432';
const source = process.env.LATENT_V1_DIR;
assert.ok(socket && isAbsolute(socket) && /^\d{1,5}$/.test(port) && source,
  'Set LATENT_PG_SOCKET and LATENT_V1_DIR for an isolated local cluster and the supplied dataset');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PG')));
const defaults = ['-X', '--no-password', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', port];
const run = promisify(execFile);
const suffix = randomBytes(5).toString('hex');
const database = `latent_phase4_test_${suffix}`;
const recoveryDb = `latent_phase4_recovery_${suffix}`;
const identityDb = `latent_phase4_identity_${suffix}`;
const created = [];
const importer = fileURLToPath(new URL('../../scripts/operational/import-v1.mjs', import.meta.url));
const migrations = ['001_ux_event_batches.sql', '002_evaluator_sessions.sql',
  'operational/001_schema.sql', 'operational/002_integrity.sql', 'operational/003_access.sql'];

function psql(input, db = database) {
  return spawnSync('psql', [...defaults, '-d', db], { input, env, encoding: 'utf8', timeout: 15_000 });
}
function sql(input, db = database) {
  const result = psql(input, db);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout.trim();
}
function rejectsSql(input, pattern, db = database) {
  const result = psql(input, db);
  assert.notEqual(result.status, 0, 'Expected PostgreSQL to reject SQL');
  assert.match(result.stderr, pattern);
}
async function importSeed(db) {
  const { stdout } = await run(process.execPath, [importer, source, '--local-socket', socket, '--port', port, '--database', db],
    { encoding: 'utf8', env, timeout: 20_000 });
  return JSON.parse(stdout);
}
function createDatabase(name) {
  sql(`create database ${name};`, 'postgres');
  created.push(name);
  sql(`create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`, name);
  for (const file of migrations) sql(readFileSync(new URL(`../../supabase/${file}`, import.meta.url), 'utf8'), name);
}

const ns = 'latent_synthetic_v1';
function adminSetup(approval = false) {
  const approvalColumn = approval ? ',approval_reference' : '';
  const approvalValue = approval ? ",'Local fixture approval'" : '';
  return `
  insert into latent_ops.datasets(key, kind) values ('rls_test', 'operational');
  insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003'),
    ('00000000-0000-0000-0000-000000000004');
  insert into latent_ops.engineers(dataset_key, staff_id, display_name, directory_role) values
    ('rls_test','A','A','engineer'), ('rls_test','B','B','engineer'), ('rls_test','S','S','supervisor'), ('rls_test','R','R','reviewer');
  insert into latent_ops.engineer_profiles(dataset_key,staff_id,availability,phone)
    values ('rls_test','A','available','test personal value'), ('rls_test','B','busy','another personal value');
  insert into latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id,role,authorized_at${approvalColumn}) values
    ('rls_test','A','00000000-0000-0000-0000-000000000001','engineer',now()-interval '1 hour'${approvalValue}),
    ('rls_test','B','00000000-0000-0000-0000-000000000002','engineer',now()-interval '1 hour'${approvalValue}),
    ('rls_test','S','00000000-0000-0000-0000-000000000003','supervisor',now()-interval '1 hour'${approvalValue}),
    ('rls_test','R','00000000-0000-0000-0000-000000000004','reviewer',now()-interval '1 hour'${approvalValue});
  insert into latent_ops.engines values ('rls_test','engine','registered');
  insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at) values
    ('rls_test','case1','engine','A case','thermal','medium',now()),
    ('rls_test','case2','engine','B case','vibration','high',now());
  begin;
  insert into latent_ops.investigations(dataset_key,alert_id) values ('rls_test','case1'), ('rls_test','case2');
  update latent_ops.investigations set status='in_progress',assigned_at=now() where dataset_key='rls_test';
  insert into latent_ops.investigation_members values
    ('rls_test','case1','A','lead',now()), ('rls_test','case1','B','collaborator',now()), ('rls_test','case2','B','lead',now());
  commit;
  `;
}
function asRole(roleNumber, statement) {
  return `set role authenticated;
    set "request.jwt.claim.sub" = '00000000-0000-0000-0000-00000000000${roleNumber}';
    ${statement}`;
}

test('Database Foundation on PostgreSQL', { timeout: 120_000 }, async t => {
  assert.equal(sql('select inet_server_addr() is null;', 'postgres'), 't', 'Test cluster must use a local Unix socket');
  try {
    sql(`do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
      end;
      $$;`, 'postgres');
    await t.test('migrations are reproducible and coexist with the existing Supabase tables', () => {
      createDatabase(database);
      createDatabase(recoveryDb);
      const dump = name => {
        const result = spawnSync('pg_dump', ['-h', socket, '-p', port, '-d', name, '-s', '--no-owner', '--schema=latent_ops'],
          { env, encoding: 'utf8', timeout: 15000 });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.replace(/^\\(?:un)?restrict .*$/gm, '');
      };
      assert.equal(dump(database), dump(recoveryDb));
      assert.equal(sql("select to_regclass('public.ux_event_batches') is not null and to_regclass('public.latent_evaluator_sessions') is not null;"), 't');
    });
    await t.test('imports V1 and prevents duplicate imports with matching provenance', async () => {
      const first = await importSeed(database);
      assert.equal(first.status, 'imported');
      assert.equal((await importSeed(database)).status, 'already_imported');
      const tables = ['engineers', 'engines', 'alerts', 'evidence_observations', 'investigations', 'investigation_members',
        'inspections', 'activity_events', 'escalation_notifications', 'completion_snapshots', 'benchmark_proposals',
        'benchmark_mappings', 'account_authorizations'];
      const counts = Object.fromEntries(tables.map(table => [table, Number(sql(`select count(*) from latent_ops.${table};`))]));
      assert.deepEqual(counts, { engineers: 8, engines: 6, alerts: 48, evidence_observations: 50, investigations: 48,
        investigation_members: 57, inspections: 37, activity_events: 181, escalation_notifications: 2, completion_snapshots: 37,
        benchmark_proposals: 6, benchmark_mappings: 3, account_authorizations: 0 });
      assert.equal(sql(`select kind || '|' || source_digest from latent_ops.datasets where key = '${ns}';`), 'synthetic_training|' + first.digest);
      assert.equal(sql(`select string_agg(engine_id,',' order by engine_id) from latent_ops.benchmark_mappings;`), 'ENG-001,ENG-002,ENG-003');
      assert.equal(sql(`select count(*) from latent_ops.engineer_qualifications where verified_at is not null;`), '0');
    });
    await t.test('rolls back a late import failure and serializes concurrent retries', async () => {
      sql(`create function public.fail_late_import() returns trigger language plpgsql
        as $$ begin raise exception 'forced late import failure'; end; $$;
        create trigger injected_import_failure before insert on latent_ops.escalation_notifications
        for each row execute function public.fail_late_import();`, recoveryDb);
      await assert.rejects(importSeed(recoveryDb), /forced late import failure/);
      for (const table of ['datasets', 'alerts', 'completion_snapshots', 'activity_events']) {
        assert.equal(sql(`select count(*) from latent_ops.${table};`, recoveryDb), '0');
      }
      sql('drop trigger injected_import_failure on latent_ops.escalation_notifications; drop function public.fail_late_import();', recoveryDb);
      const outcomes = await Promise.all([importSeed(recoveryDb), importSeed(recoveryDb)]);
      assert.deepEqual(outcomes.map(result => result.status).sort(), ['already_imported', 'imported']);
      assert.equal(sql('select count(*) from latent_ops.alerts;', recoveryDb), '48');
    });
    await t.test('enforces referential integrity, one lead, valid transitions and a closure outcome', () => {
      rejectsSql(`insert into latent_ops.evidence_observations(dataset_key,evidence_id,alert_id,sensor,unit,value,sample_kind,dataset_kind,flight)
        values ('${ns}','bad','missing_alert','EGT','°C',700,'observed_demo','synthetic_training',130);`, /foreign key constraint/);
      rejectsSql(`insert into latent_ops.investigation_members
        select '${ns}','ALT-039',e.staff_id,'lead',now()
        from latent_ops.engineers e where not exists (select from latent_ops.investigation_members m
          where m.dataset_key=e.dataset_key and m.alert_id='ALT-039' and m.staff_id=e.staff_id) limit 1;`, /one_investigation_lead/);
      rejectsSql(`update latent_ops.investigations set status='in_progress', assigned_at=now()
        where dataset_key='${ns}' and alert_id='ALT-001';`, /invalid team/);
      rejectsSql(`update latent_ops.investigations set status='closed', assigned_at=now(),closed_at=now(),inspection_no=1
        where dataset_key='${ns}' and alert_id='ALT-001';`, /Assign the case before closing/);
      rejectsSql(`update latent_ops.investigations set status='closed',closed_at=now()
        where dataset_key='${ns}' and alert_id='ALT-039';`, /check constraint/);
      rejectsSql(`insert into latent_ops.escalation_notifications
        select dataset_key,'duplicate',alert_id,recipient_staff_id,kind,deadline_at,created_at,read_at
        from latent_ops.escalation_notifications limit 1;`, /duplicate key/);
      rejectsSql('update latent_ops.escalation_notifications set deadline_at=deadline_at-interval \'1 minute\';', /immutable/);
    });
    await t.test('preserves historical identities and outcomes across reopening and a second completion', () => {
      const prior = sql(`select team from latent_ops.completion_snapshots where dataset_key='${ns}' and alert_id='ALT-002';`);
      rejectsSql("update latent_ops.completion_snapshots set team='[]'::jsonb;", /append-only/);
      rejectsSql("update latent_ops.inspections set finding='false_alarm';", /append-only/);
      rejectsSql("delete from latent_ops.activity_events;", /append-only/);
      rejectsSql(`delete from latent_ops.investigation_members where dataset_key='${ns}' and alert_id='ALT-002';`, /Reopen a closed case/);
      sql(`begin;
        update latent_ops.investigations set status='in_progress', closed_at=null, inspection_no=null
          where dataset_key='${ns}' and alert_id='ALT-002';
        update latent_ops.engineers set display_name='Updated test directory name'
          where dataset_key='${ns}' and staff_id=(select lead_staff_id from latent_ops.completion_snapshots
            where dataset_key='${ns}' and alert_id='ALT-002');
        update latent_ops.investigation_members set role='collaborator'
          where dataset_key='${ns}' and alert_id='ALT-002' and role='lead';
        insert into latent_ops.investigation_members
          select '${ns}','ALT-002',e.staff_id,'lead',now()
          from latent_ops.engineers e join latent_ops.engineer_qualifications q using (dataset_key,staff_id)
          where e.dataset_key='${ns}' and e.directory_role='engineer' and q.category='thermal'
            and not exists (select from latent_ops.investigation_members m
              where m.dataset_key=e.dataset_key and m.alert_id='ALT-002' and m.staff_id=e.staff_id)
          order by e.staff_id limit 1;
        insert into latent_ops.inspections(dataset_key,alert_id,inspection_no,record_source,recorded_by,recorded_at,finding,verification)
          select dataset_key,alert_id,2,'synthetic_training',staff_id,now(),'further_inspection_required','not_verified'
          from latent_ops.investigation_members where dataset_key='${ns}' and alert_id='ALT-002' and role='lead';
        update latent_ops.investigations set status='closed', closed_at=now(), inspection_no=2
          where dataset_key='${ns}' and alert_id='ALT-002';
        commit;`);
      assert.equal(sql(`select team from latent_ops.completion_snapshots where dataset_key='${ns}' and alert_id='ALT-002' and inspection_no=1;`), prior);
      assert.match(sql(`select team from latent_ops.completion_snapshots where dataset_key='${ns}' and alert_id='ALT-002' and inspection_no=2;`),
        /Updated test directory name/);
      assert.equal(sql(`select count(distinct lead_staff_id) from latent_ops.completion_snapshots where dataset_key='${ns}' and alert_id='ALT-002';`), '2');
    });
    await t.test('enforces RLS for anonymous, unlinked, engineer, supervisor and reviewer access', () => {
      sql(adminSetup());
      rejectsSql('set role anon; select * from latent_ops.alerts;', /permission denied/);
      rejectsSql('set role service_role; select * from latent_ops.alerts;', /permission denied/);
      assert.equal(sql('set role authenticated; select count(*) from latent_ops.alerts;'), '0');
      assert.equal(sql(asRole(1, 'select string_agg(alert_id,\',\') from latent_ops.investigations;')), 'case1');
      assert.equal(sql(asRole(2, 'select count(*) from latent_ops.investigations;')), '2');
      assert.equal(sql(asRole(3, 'select count(*) from latent_ops.investigations;')), '2');
      assert.equal(sql(asRole(4, 'select count(*) from latent_ops.investigations;')), '2');
      assert.equal(sql(asRole(1, 'select phone from latent_ops.engineer_profiles;')), 'test personal value');
      assert.equal(sql(asRole(4, 'select count(*) from latent_ops.engineer_profiles;')), '0');
      assert.equal(sql(asRole(3, `select count(*) from latent_ops.alerts where dataset_key='${ns}';`)), '0');
      for (const actor of [1, 3, 4]) {
        rejectsSql(asRole(actor, "update latent_ops.investigations set status='open';"), /permission denied/);
        rejectsSql(asRole(actor, "update latent_ops.engineer_profiles set phone='new';"), /permission denied/);
      }
      rejectsSql(asRole(1, 'select * from latent_ops.account_authorizations;'), /permission denied/);
      rejectsSql(`insert into latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id,role)
        values ('${ns}','STF-001','00000000-0000-0000-0000-000000000001','supervisor');`, /foreign key constraint/);
      sql(`insert into latent_ops.activity_events(dataset_key,event_id,alert_id,dataset_kind,origin,occurred_at,kind,actor_staff_id,actor_user_id)
        values ('rls_test','linked_event','case1','operational','authenticated_activity',now(),'review_note','A','00000000-0000-0000-0000-000000000001');`);
      assert.equal(sql(asRole(1, 'select actor_staff_id from latent_ops.activity_events;')), 'A');
      rejectsSql(asRole(1, 'select actor_user_id from latent_ops.activity_events;'), /permission denied/);
      rejectsSql(`insert into latent_ops.activity_events(dataset_key,event_id,alert_id,dataset_kind,origin,occurred_at,kind,actor_staff_id,actor_user_id)
        values ('rls_test','mismatched_actor','case1','operational','authenticated_activity',now(),'review_note','A','00000000-0000-0000-0000-000000000002');`, /authorized account at the event time/);
      sql(`begin;
        insert into latent_ops.inspections(dataset_key,alert_id,inspection_no,record_source,recorded_by,recorded_at,finding,verification)
          values ('rls_test','case1',1,'operational','A',now(),'unsure','not_verified');
        update latent_ops.investigations set status='closed', closed_at=now(), inspection_no=1 where dataset_key='rls_test' and alert_id='case1';
        update latent_ops.investigations set status='open', assigned_at=null, closed_at=null, inspection_no=null where dataset_key='rls_test' and alert_id='case1';
        delete from latent_ops.investigation_members where dataset_key='rls_test' and alert_id='case1';
        commit;`);
      assert.equal(sql(asRole(1, 'select count(*) from latent_ops.investigations;')), '0');
      assert.equal(sql(asRole(1, 'select count(*) from latent_ops.completion_snapshots;')), '1');
      assert.equal(sql(asRole(1, 'select finding from latent_ops.inspections;')), 'unsure');
    });

    createDatabase(identityDb);
    sql(readFileSync(new URL('../../supabase/operational/004_identity.sql', import.meta.url), 'utf8'), identityDb);
    sql(adminSetup(true), identityDb);
    sql(`alter table auth.users add banned_until timestamptz, add deleted_at timestamptz;
      insert into auth.users(id) values ('00000000-0000-0000-0000-000000000005');
      insert into latent_ops.datasets(key,kind) values ('other_operational','operational');
      insert into latent_ops.datasets(key,kind,version,snapshot_at,source_digest)
        values ('training_only','synthetic_training','Fixture',now(),repeat('a',64));
      insert into latent_ops.engineer_qualifications(dataset_key,staff_id,category,dataset_kind,verified_at,authority_reference) values
        ('rls_test', 'A', 'thermal', 'operational', now(), 'Fixture certificate'),
        ('rls_test', 'A', 'vibration', 'operational', null, null);
      insert into public.latent_evaluator_sessions(evaluator_id, token_hash, expires_at)
        select id, repeat(right(id::text,1),64), now()+interval '1 hour' from auth.users;`, identityDb);
    const rpc = (name, actor, args = '') => JSON.parse(sql(
      `set role service_role; select public.latent_phase4_${name}(repeat('${actor}',64),'rls_test'${args});`, identityDb));
    const updateProfile = (actor, staff, payload) => rpc('update_profile', actor, `,'${staff}','${JSON.stringify(payload)}'`);
    await t.test('operational identity is linked by approved account UUID and dataset only', () => {
      const { profile } = rpc('identity', 1);
      assert.equal(profile.staffId, 'A');
      assert.equal(profile.role, 'engineer');
      assert.deepEqual(profile.qualifications, ['thermal']);
      assert.equal(rpc('identity', 3).profile.role, 'supervisor');
      assert.deepEqual(rpc('identity', 5), { status: 'unlinked' });
      assert.equal(sql(`select public.latent_phase4_identity(repeat('1',64),'other_operational')->>'status';`, identityDb), 'unlinked');
      rejectsSql(`select public.latent_phase4_identity(repeat('1',64),'training_only');`, /scope unavailable/, identityDb);
      rejectsSql(`set role authenticated; select public.latent_phase4_identity(repeat('1',64),'rls_test');`, /permission denied/, identityDb);
      rejectsSql(`set role anon; select public.latent_phase4_update_profile(repeat('1',64),'rls_test','A','{}');`, /permission denied/, identityDb);
      rejectsSql(`set role authenticated; select public.latent_phase4_case_access(repeat('1',64),'rls_test','case1');`, /permission denied/, identityDb);
    });
    await t.test('profile writes persist for the current engineer and protect managed fields and other accounts', () => {
      const before = rpc('identity', 1).profile;
      const payload = { workPhone: '+1 (212) 555-0101', availability: 'busy' };
      assert.deepEqual(updateProfile(1, 'A', payload).profile, { ...before, ...payload });
      assert.deepEqual(rpc('identity', 1).profile, { ...before, ...payload });
      assert.equal(rpc('identity', 2).profile.workPhone, 'another personal value');
      assert.equal(updateProfile(1, 'B', payload).status, 'identity_changed');
      assert.equal(updateProfile(4, 'R', payload).status, 'forbidden');
      for (const rejected of [{ workPhone: '555' }, { availability: 'on-call' }, { availability: null },
        { role: 'supervisor' }, { name: 'Imposter' }, { qualifications: ['thermal'] }, { staffId: 'B' }, { photoUrl: '/fake' }]) {
        assert.equal(updateProfile(1, 'A', rejected).status, 'invalid');
      }
      assert.equal(updateProfile(1, 'A', { workPhone: null }).profile.workPhone, null);
      assert.equal(rpc('identity', 1).profile.availability, 'busy');
    });
    await t.test('case lookup scopes leadership to individual investigations and uses indistinguishable denials', () => {
      assert.deepEqual(rpc('case_access', 1, ",'case1'"), { status: 'authorized', alertId: 'case1', caseRole: 'lead' });
      assert.deepEqual(rpc('case_access', 2, ",'case1'"), { status: 'authorized', alertId: 'case1', caseRole: 'collaborator' });
      assert.deepEqual(rpc('case_access', 2, ",'case2'"), { status: 'authorized', alertId: 'case2', caseRole: 'lead' });
      assert.deepEqual(rpc('case_access', 1, ",'case2'"), rpc('case_access', 1, ",'missing'"));
      assert.deepEqual(rpc('case_access', 3, ",'case2'"), { status: 'authorized', alertId: 'case2', caseRole: null });
      assert.deepEqual(rpc('case_access', 4, ",'case1'"), { status: 'authorized', alertId: 'case1', caseRole: null });
    });
    sql(readFileSync(new URL('../../supabase/operational/005_workspace_read.sql', import.meta.url), 'utf8'), identityDb);
    const workspaceRead = (actor, training = false, caseId = null) => JSON.parse(sql(
      `set role service_role; select public.latent_phase4_workspace_read(repeat('${actor}',64),'rls_test',${training},${caseId === null ? 'null' : `'${caseId}'`});`,
      identityDb));
    await t.test('workspace reads enforce organization and per-case scope without exposing account identifiers', () => {
      assert.deepEqual(workspaceRead(1).cases.map(item => item.id), ['case1']);
      assert.deepEqual(workspaceRead(1, false, 'case2'), { status: 'not_found' });
      assert.deepEqual(workspaceRead(1, false, 'missing'), { status: 'not_found' });
      assert.equal(workspaceRead(3).cases.length, 2);
      assert.deepEqual(workspaceRead(5), { status: 'unlinked' });
      assert.deepEqual(workspaceRead(1, true), { status: 'forbidden' });
      for (const role of ['anon', 'authenticated']) {
        rejectsSql(`set role ${role}; select public.latent_phase4_workspace_read(repeat('1',64),'rls_test',true,null);`, /permission denied/, identityDb);
      }
      rejectsSql('set role service_role; update latent_ops.training_read_grants set revoked_at=now();', /permission denied/, identityDb);
      assert.doesNotMatch(JSON.stringify(workspaceRead(3)), /token_hash|evaluator_id|actor_user_id|organization_email/);
    });
    await t.test('generated SQL imports the exact V1 namespace once and enforces explicit training grants', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'latent-v1-hosted-test-'));
      try {
        const output = dir + '/import.sql';
        const response = await run(process.execPath, [importer, source, '--emit-hosted-sql', output], { env, encoding: 'utf8' });
        const report = JSON.parse(response.stdout);
        assert.equal(report.status, 'generated');
        const data = readFileSync(output, 'utf8');
        rejectsSql(data, /Expected Phase 4 development namespace/, identityDb);
        sql("insert into latent_ops.datasets(key,kind) values ('phase4_development','operational');", identityDb);
        assert.match(sql(data, identityDb), /^imported\|latent_synthetic_v1\|/);
        assert.match(sql(data, identityDb), /^already_imported\|latent_synthetic_v1\|/);
        assert.deepEqual(workspaceRead(1, true), { status: 'forbidden' });
        sql(`insert into latent_ops.training_read_grants(dataset_key,staff_id,auth_user_id,approval_reference)
          select dataset_key,staff_id,auth_user_id,'Disposable validation' from latent_ops.account_authorizations where staff_id='A';`, identityDb);
        const snapshot = workspaceRead(1, true);
        assert.equal(snapshot.provenance.kind, 'synthetic_training');
        assert.equal(snapshot.provenance.sourceDigest, report.digest);
        assert.equal(snapshot.engines.length, 6);
        assert.deepEqual(snapshot.engines.filter(item => item.benchmark).map(item => item.benchmark.unitId), [1, 2, 3]);
        assert.equal(snapshot.cases.length, 48);
        assert.equal(snapshot.cases.flatMap(item => item.completions).length, 37);
        assert.deepEqual(workspaceRead(2, true), { status: 'forbidden' });
        assert.equal(workspaceRead(1, false).cases.length, 1);
        rejectsSql(asRole(1, "update latent_ops.investigations set status='open' where dataset_key='latent_synthetic_v1';"),
          /permission denied/, identityDb);
        rejectsSql(asRole(1, "update latent_ops.investigations set status='open' where dataset_key='rls_test';"),
          /permission denied/, identityDb);
        assert.equal(sql("select count(*) from latent_ops.account_authorizations where dataset_key='latent_synthetic_v1';", identityDb), '0');
        const recorded = snapshot.cases.find(item => item.completions.length);
        const captured = recorded.completions[0].team[0];
        const currentName = sql(`begin; update latent_ops.engineers set display_name='Edited roster for fixture'
          where dataset_key='latent_synthetic_v1'; select (public.latent_phase4_workspace_read(repeat('1',64),'rls_test',true,
          '${recorded.id}')#>>'{cases,0,completions,0,team,0,displayName}'); rollback;`, identityDb);
        assert.equal(currentName, captured.displayName);
        if (process.env.LATENT_STAGE3_BROWSER_FIXTURE) {
          writeFileSync(process.env.LATENT_STAGE3_BROWSER_FIXTURE, JSON.stringify(snapshot), { mode: 0o600 });
        }
        sql("update latent_ops.training_read_grants set revoked_at=now() where staff_id='A';", identityDb);
        assert.deepEqual(workspaceRead(1, true), { status: 'forbidden' });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
    await t.test('former members retain their completion without current team, evidence or activity access', () => {
      sql(`begin;
        insert into latent_ops.inspections(dataset_key,alert_id,inspection_no,record_source,recorded_by,recorded_at,finding,verification)
          values ('rls_test','case1',1,'operational','A',now(),'unsure','not_verified');
        update latent_ops.investigations set status='closed',closed_at=now(),inspection_no=1
          where dataset_key='rls_test' and alert_id='case1';
        update latent_ops.investigations set status='in_progress',closed_at=null,inspection_no=null
          where dataset_key='rls_test' and alert_id='case1';
        delete from latent_ops.investigation_members where dataset_key='rls_test' and alert_id='case1' and staff_id='A';
        update latent_ops.investigation_members set role='lead'
          where dataset_key='rls_test' and alert_id='case1' and staff_id='B';
        insert into latent_ops.evidence_observations(dataset_key,evidence_id,alert_id,sensor,unit,value,sample_kind,dataset_kind,flight)
          values ('rls_test','current-only','case1','EGT','°C',700,'recorded_operational','operational',130);
        commit;`, identityDb);
      const [past] = workspaceRead(1, false, 'case1').cases;
      assert.equal(past.currentRead, false);
      assert.equal(past.status, 'closed');
      assert.deepEqual(past.team, []);
      assert.deepEqual(past.observations, []);
      assert.deepEqual(past.activity, []);
      assert.equal(past.completions[0].leadId, 'A');
      const [current] = workspaceRead(2, false, 'case1').cases;
      assert.equal(current.currentRead, true);
      assert.equal(current.status, 'in_progress');
      assert.equal(current.observations[0].id, 'current-only');
      assert.equal(current.team[0].staffId, 'B');
    });
    sql("update latent_ops.training_read_grants set revoked_at=null where dataset_key='rls_test' and staff_id='A';", identityDb);
    const v1Before = workspaceRead(1, true);
    assert.equal(v1Before.cases.length, 48);
    sql(readFileSync(new URL('../../supabase/operational/006_investigation_lifecycle.sql', import.meta.url), 'utf8'), identityDb);
    assert.deepEqual(workspaceRead(1, true), v1Before);
    const caseA = 'LIFE-TEST-001';
    const caseB = 'LIFE-TEST-002';
    const stage4 = {};
    const staff = { 1: 'A', 2: 'B', 3: 'S', 4: 'R', 5: 'U' };
    const key = id => '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
    const commandSql = (actor, alert, revision, id, command, dataset = 'rls_test', expected = staff[actor]) =>
      `set role service_role; select public.latent_phase4_investigation_lifecycle(
        repeat('${actor}',64),'${dataset}','${alert}','${expected}'${command ? `,${revision},'${key(id)}','${JSON.stringify(command)}'` : ''});`;
    const lifecycle = (...args) => JSON.parse(sql(commandSql(...args), identityDb));
    const snapshot = (label, actor, alert = caseA) => {
      stage4[label] = { workspace: workspaceRead(actor), control: lifecycle(actor, alert) };
    };
    sql(`insert into latent_ops.engines values ('rls_test','LIFE-TEST-ENGINE','fictional'), ('rls_test','LIFE-TEST-VIB-ENGINE','fictional');
      insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at) values
      ('rls_test','${caseA}','LIFE-TEST-ENGINE','Synthetic lifecycle test · Thermal workflow','thermal','high',now()),
      ('rls_test','${caseB}','LIFE-TEST-VIB-ENGINE','Synthetic lifecycle test · Vibration workflow','vibration','medium',now()),
      ('rls_test','qualification-check','engine','Fixture qualification check','thermal','medium',now());
      insert into latent_ops.investigations(dataset_key,alert_id)
        values ('rls_test','${caseA}'), ('rls_test','${caseB}'), ('rls_test','qualification-check');
      insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
        select a.dataset_key,ids.alert_id,a.staff_id,a.auth_user_id,'Local fixture only'
        from latent_ops.account_authorizations a cross join (values ('${caseA}'),('${caseB}')) ids(alert_id)
        where a.dataset_key='rls_test' and staff_id in ('A','B','S');`, identityDb);

    await t.test('lifecycle access denies missing enrollment, unrelated scopes, and client-role RPCs', () => {
      assert.equal(lifecycle(1, caseA, 0, 1, { kind: 'assign', targetStaffId: 'A' }).status, 'not_found');
      assert.equal(lifecycle(4, caseA, 0, 1, { kind: 'assign', targetStaffId: 'A' }).status, 'not_found');
      assert.equal(lifecycle(5, caseA, 0, 1, { kind: 'assign', targetStaffId: 'A' }).status, 'unlinked');
      assert.equal(lifecycle(3, caseA, 0, 1, { kind: 'assign', targetStaffId: 'A' }, 'rls_test', 'B').status, 'identity_changed');
      assert.equal(lifecycle(3, caseA, 0, 1, { kind: 'assign', targetStaffId: 'A' }, 'other_operational').status, 'unlinked');
      assert.equal(lifecycle(3, 'ALT-039', 0, 1, { kind: 'reopen' }, ns).status, 'not_found');
      assert.equal(workspaceRead(4, false, caseA).status, 'not_found');
      assert.equal(rpc('case_access', 4, `,\'${caseA}\'`).status, 'not_found');
      assert.equal(workspaceRead(4).engines.some(item => item.id === 'LIFE-TEST-ENGINE'), false);
      assert.equal(sql(asRole(4, "select count(*) from latent_ops.alerts where alert_id like 'LIFE-TEST-%';"), identityDb), '0');
      assert.equal(sql(asRole(3, "select count(*) from latent_ops.alerts where alert_id like 'LIFE-TEST-%';"), identityDb), '2');
      for (const role of ['anon', 'authenticated']) {
        rejectsSql(commandSql(3, caseA).replace('service_role', role), /permission denied/, identityDb);
      }
      rejectsSql('set role service_role; delete from latent_ops.lifecycle_test_authorizations;', /permission denied/, identityDb);
    });
    await t.test('lifecycle applies category qualifications in operational cases and checks state and target', () => {
      assert.equal(lifecycle(3, 'qualification-check', 0, 2, { kind: 'assign', targetStaffId: 'B' }).status, 'ineligible');
      assert.equal(lifecycle(3, 'qualification-check', 0, 3, { kind: 'close' }).status, 'forbidden');
      assert.deepEqual(lifecycle(3, 'qualification-check', 0, 4, { kind: 'assign', targetStaffId: 'A' }), { status: 'saved', revision: 1 });
      assert.equal(lifecycle(2, 'qualification-check', 1, 5, { kind: 'close' }).status, 'not_found');
      assert.equal(lifecycle(3, caseA, 0, 6, { kind: 'assign', targetStaffId: 'R' }).status, 'ineligible');
      assert.equal(lifecycle(3, caseA, 0, 7, { kind: 'assign', targetStaffId: 'A', actor: 'S' }).status, 'invalid');
      snapshot('open', 3);
    });
    await t.test('case locking serializes racing assignments and duplicate operation IDs return one receipt', async () => {
      const concurrent = await Promise.all([['A', 10], ['B', 11]].map(async ([target, id]) => {
        const { stdout } = await run('psql', [...defaults, '-d', identityDb, '-c',
          commandSql(3, caseB, 0, id, { kind: 'assign', targetStaffId: target })], { env, timeout: 15_000 });
        return JSON.parse(stdout.trim()).status;
      }));
      assert.deepEqual(concurrent.sort(), ['conflict', 'saved']);
      assert.equal(sql(`select count(*) from latent_ops.investigation_members where alert_id='${caseB}' and role='lead';`, identityDb), '1');
      const assign = { kind: 'assign', targetStaffId: 'A' };
      assert.deepEqual(lifecycle(3, caseA, 0, 12, assign), { status: 'saved', revision: 1 });
      assert.deepEqual(lifecycle(3, caseA, 0, 12, assign), { status: 'saved', revision: 1 });
      assert.equal(lifecycle(3, caseA, 0, 12, { kind: 'assign', targetStaffId: 'B' }).status, 'conflict');
      assert.equal(sql(`select count(*) from latent_ops.activity_events where alert_id='${caseA}';`, identityDb), '1');
      snapshot('assigned', 3);
      snapshot('engineerAssigned', 1);
    });
    await t.test('removing a collaborator or revoking test enrollment withdraws access in the same session', () => {
      const team = workspaceRead(3, false, caseB).cases[0].team;
      const collaborator = team[0].staffId === 'A' ? 'B' : 'A';
      const actor = collaborator === 'B' ? 2 : 1;
      assert.equal(lifecycle(3, caseB, 1, 50, { kind: 'add_collaborator', targetStaffId: collaborator }).status, 'saved');
      assert.equal(lifecycle(actor, caseB).status, 'available');
      assert.equal(workspaceRead(actor, false, caseB).cases[0].currentRead, true);
      assert.equal(lifecycle(3, caseB, 2, 51, { kind: 'remove_collaborator', targetStaffId: collaborator }).status, 'saved');
      assert.deepEqual(workspaceRead(actor, false, caseB), { status: 'not_found' });
      assert.deepEqual(lifecycle(actor, caseB), lifecycle(actor, 'missing-case'));
      assert.deepEqual(lifecycle(actor, caseB, 3, 52, { kind: 'reopen' }), { status: 'not_found' });

      assert.equal(lifecycle(3, caseB, 3, 53, { kind: 'add_collaborator', targetStaffId: collaborator }).status, 'saved');
      sql(`update latent_ops.lifecycle_test_authorizations set revoked_at=now()
        where dataset_key='rls_test' and alert_id='${caseB}' and staff_id='${collaborator}';`, identityDb);
      assert.deepEqual(lifecycle(actor, caseB), { status: 'not_found' });
      assert.deepEqual(workspaceRead(actor, false, caseB), { status: 'not_found' });
      assert.equal(lifecycle(3, caseB, 4, 54, { kind: 'transfer_lead', targetStaffId: collaborator }).status, 'ineligible');
      assert.equal(lifecycle(3, caseB, 4, 55, { kind: 'remove_collaborator', targetStaffId: collaborator }).status, 'saved');
      assert.deepEqual(workspaceRead(3, false, caseB).cases[0].team, team);
    });
    await t.test('only authorized lead or supervisor manages membership and the audit preserves transfer history', () => {
      assert.equal(lifecycle(1, caseA, 1, 13, { kind: 'add_collaborator', targetStaffId: 'S' }).status, 'saved');
      assert.equal(lifecycle(3, caseA, 2, 14, { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified' }).status, 'forbidden');
      assert.equal(lifecycle(2, caseA, 2, 15, { kind: 'transfer_lead', targetStaffId: 'B' }).status, 'not_found');
      assert.equal(lifecycle(1, caseA, 2, 16, { kind: 'remove_collaborator', targetStaffId: 'A' }).status, 'conflict');
      assert.equal(lifecycle(1, caseA, 2, 17, { kind: 'remove_collaborator', targetStaffId: 'S' }).status, 'saved');
      assert.equal(lifecycle(1, caseA, 3, 18, { kind: 'add_collaborator', targetStaffId: 'B' }).status, 'saved');
      const joined = workspaceRead(1, false, caseA).cases[0].team.find(member => member.staffId === 'B').joinedAt;
      assert.equal(lifecycle(2, caseA, 4, 19, { kind: 'remove_collaborator', targetStaffId: 'B' }).status, 'forbidden');
      const transfer = { kind: 'transfer_lead', targetStaffId: 'B' };
      assert.equal(lifecycle(1, caseA, 4, 20, transfer).status, 'saved');
      assert.deepEqual(lifecycle(1, caseA, 4, 20, transfer), { status: 'saved', revision: 5 });
      assert.equal(lifecycle(1, caseA).status, 'not_found');
      assert.deepEqual(workspaceRead(2, false, caseA).cases[0].team.map(({ staffId, role, joinedAt }) => [staffId, role, joinedAt]), [['B','lead',joined]]);
      const audit = JSON.parse(sql(`select lifecycle_details from latent_ops.activity_events where alert_id='${caseA}' and kind='lead_transferred';`, identityDb));
      assert.deepEqual(audit.fromTeam.map(item => item.staffId), ['A','B']);
      assert.deepEqual(audit.toTeam.map(item => item.staffId), ['B']);
      assert.equal(lifecycle(2, caseA, 5, 21, { kind: 'add_collaborator', targetStaffId: 'A' }).status, 'saved');
      snapshot('beforeInspection', 2);
    });
    await t.test('inspection validation, atomic closure, and preserved records after reopening', () => {
      assert.equal(lifecycle(2, caseA, 6, 22, { kind: 'close' }).status, 'forbidden');
      assert.equal(lifecycle(1, caseA, 6, 23, { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified' }).status, 'forbidden');
      for (const fields of [{ finding: 'confirmed_fault' }, { rootCause: 'unproven' },
        { verification: 'verified', evidenceReference: 'TEST ONLY' }, { evidenceReference: 'over'.repeat(100) }]) {
        assert.equal(lifecycle(2, caseA, 6, 24, { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified', ...fields }).status, 'invalid_inspection');
      }
      assert.equal(lifecycle(1, 'qualification-check', 1, 25, { kind: 'record_inspection', finding: 'confirmed_fault', verification: 'verified' }).status, 'invalid_inspection');
      assert.equal(lifecycle(2, caseA, 6, 26, { kind: 'record_inspection', finding: 'further_inspection_required',
        verification: 'not_verified', evidenceReference: 'TEST-WORKSHEET-01' }).status, 'saved');
      snapshot('inspection', 2);
      assert.equal(lifecycle(3, caseA, 7, 27, { kind: 'close' }).status, 'forbidden');
      assert.equal(lifecycle(2, caseA, 7, 28, { kind: 'close' }).status, 'saved');
      snapshot('closed', 3);
      snapshot('engineerClosed', 2);
      const closed = workspaceRead(1, false, caseA).cases[0];
      assert.equal(closed.status, 'closed');
      assert.equal(closed.completions[0].leadId, 'B');
      assert.equal(closed.completions[0].recordedBy, 'B');
      assert.deepEqual(closed.completions[0].team.map(member => member.staffId).sort(), ['A','B']);
      rejectsSql(`update latent_ops.completion_snapshots set completed_at=now() where alert_id='${caseA}';`, /append-only/, identityDb);
      rejectsSql(`update latent_ops.inspections set evidence_reference='revision' where alert_id='${caseA}';`, /append-only/, identityDb);
      assert.equal(lifecycle(2, caseA, 8, 29, { kind: 'reopen' }).status, 'forbidden');
      assert.equal(lifecycle(3, caseA, 8, 30, { kind: 'reopen' }).status, 'saved');
      snapshot('reopened', 3);
      const former = workspaceRead(1, false, caseA).cases[0];
      assert.equal(former.currentRead, false);
      assert.deepEqual(former.completions, closed.completions);
      assert.equal(lifecycle(3, caseA, 9, 31, { kind: 'assign', targetStaffId: 'B' }).status, 'saved');
      assert.equal(lifecycle(2, caseA, 10, 32, { kind: 'close' }).status, 'forbidden');
      assert.equal(lifecycle(2, caseA, 10, 33, { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified' }).status, 'saved');
      assert.equal(lifecycle(2, caseA, 11, 34, { kind: 'close' }).status, 'saved');
      assert.equal(workspaceRead(2, false, caseA).cases[0].completions.length, 2);
    });
    await t.test('an audit failure rolls back ownership, revision and inspection updates', () => {
      sql(`create function public.fail_lifecycle_audit() returns trigger language plpgsql
        as $$ begin raise exception 'forced lifecycle audit failure'; end; $$;
        create trigger injected_lifecycle_failure before insert on latent_ops.activity_events for each row
          when (new.operation_id is not null) execute function public.fail_lifecycle_audit();`, identityDb);
      const before = workspaceRead(3, false, caseA);
      rejectsSql(commandSql(3, caseA, 12, 35, { kind: 'reopen' }), /forced lifecycle audit failure/, identityDb);
      assert.deepEqual(workspaceRead(3, false, caseA), before);
      assert.equal(lifecycle(3, caseA).revision, 12);
      rejectsSql(commandSql(1, 'qualification-check', 1, 36,
        { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified' }), /forced lifecycle audit failure/, identityDb);
      assert.deepEqual(lifecycle(1, 'qualification-check').inspections, []);
      assert.equal(lifecycle(1, 'qualification-check').revision, 1);
      sql('drop trigger injected_lifecycle_failure on latent_ops.activity_events; drop function public.fail_lifecycle_audit();', identityDb);
      assert.deepEqual(workspaceRead(1, true), v1Before);
      if (process.env.LATENT_STAGE4_BROWSER_FIXTURE) writeFileSync(process.env.LATENT_STAGE4_BROWSER_FIXTURE, JSON.stringify(stage4));
    });
    await t.test('the exact hosted review scripts provision only the proposed fixture records', () => {
      sql(`insert into latent_ops.engineers(dataset_key,staff_id,display_name,directory_role) values
          ('phase4_development','TEST-ENG-001','Alex Morgan','engineer'),
          ('phase4_development','TEST-SUP-001','James Carter','supervisor');
        insert into latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id,role,approval_reference)
          values ('phase4_development','TEST-ENG-001','00000000-0000-0000-0000-000000000001','engineer','local fixture'),
          ('phase4_development','TEST-SUP-001','00000000-0000-0000-0000-000000000003','supervisor','local fixture');`, identityDb);
      const packageFile = name => readFileSync(new URL(`../../docs/phase4/investigation-lifecycle/hosted-review/${name}`, import.meta.url), 'utf8');
      sql(packageFile('proposed-test-cases.sql'), identityDb);
      rejectsSql(packageFile('proposed-test-cases.sql'), /Reserved test records already exist/, identityDb);
      const checks = sql(packageFile('verify.sql'), identityDb);
      assert.match(checks, /48\|0\|37/);
      assert.match(checks, /LIFE-TEST-001\|Synthetic lifecycle test · Thermal workflow\|open\|0\|0\|0\|0\|0/);
      assert.match(checks, /LIFE-TEST-002\|TEST-SUP-001\|James Carter\|supervisor\|t/);
      assert.equal(sql("select count(*) from latent_ops.lifecycle_test_authorizations where dataset_key='phase4_development';", identityDb), '4');
      assert.deepEqual(workspaceRead(1, true), v1Before);
    });
    const v1NoticeRows = sql(`select jsonb_agg(to_jsonb(n) order by notification_id) from latent_ops.escalation_notifications n where dataset_key='${ns}';`, identityDb);
    const stage5Migration = readFileSync(new URL('../../supabase/operational/007_escalation_notifications.sql', import.meta.url), 'utf8');
    assert.equal(stage5Migration, readFileSync(new URL('../../docs/phase4/escalation-notifications/hosted-review/007_escalation_notifications.sql', import.meta.url), 'utf8'));
    sql(stage5Migration, identityDb);
    const inboxStatement = (actor, id, dataset = 'rls_test', expected = staff[actor]) =>
      `set role service_role; select public.latent_phase4_notifications(
        repeat('${actor}',64),'${dataset}','${expected}'${id ? `,'${id}'` : ''});`;
    const inbox = (...args) => JSON.parse(sql(inboxStatement(...args), identityDb));
    const runner = "select latent_ops.process_assignment_escalations('rls_test');";
    const eventNotice = (alert, revision) => sql(`select 'event-' || event_id from latent_ops.activity_events
      where dataset_key='rls_test' and alert_id='${alert}' and case_revision=${revision};`, identityDb);

    await t.test('notification permissions follow the verified session, exact recipient and current case access', () => {
      assert.equal(inbox(5).status, 'unlinked');
      assert.equal(inbox(1, undefined, ns).status, 'not_found');
      assert.equal(inbox(1, undefined, 'other_operational').status, 'unlinked');
      assert.equal(inbox(1, undefined, 'rls_test', 'B').status, 'identity_changed');
      assert.deepEqual(inbox(4).items, []);
      for (const role of ['anon','authenticated']) {
        rejectsSql(inboxStatement(1).replace('service_role', role), /permission denied/, identityDb);
      }
      rejectsSql('set role service_role; ' + runner, /permission denied/, identityDb);
      rejectsSql('set role service_role; select * from latent_ops.investigation_notification_reads;', /permission denied/, identityDb);

      const assignedId = eventNotice(caseA, 1);
      const revokedId = eventNotice(caseA, 9);
      const previous = inbox(1);
      assert.equal(previous.items.some(item => item.id === assignedId), false, 'Prior details are hidden after membership ends');
      assert.deepEqual(previous.items.find(item => item.id === revokedId), {
        id: revokedId, kind: 'access_ended', createdAt: previous.items.find(item => item.id === revokedId).createdAt,
        readAt: null, alertId: null, title: null, actorName: null, deadlineAt: null, syntheticTest: false,
      });
      assert.deepEqual(inbox(4, revokedId), { status: 'not_found' });
      assert.deepEqual(inbox(1, assignedId), { status: 'not_found' });
      const benItems = inbox(2).items;
      assert.equal(benItems.some(item => item.kind === 'lead_transferred' && item.alertId === caseA && item.actorName === 'A'), true);
      assert.equal(benItems.some(item => item.kind === 'case_reopened' && item.alertId === caseA), true);
      assert.equal(inbox(3).items.some(item => item.kind === 'case_closed' && item.alertId === caseA), true);
      assert.doesNotMatch(JSON.stringify(inbox(2)), /actor_user_id|auth_user_id|token_hash|command_sha256/);
    });

    await t.test('concurrent mark-read calls keep the original authenticated receipt and unread count', async () => {
      const id = eventNotice(caseA, 9);
      const before = inbox(1).unread;
      const results = await Promise.all([1,2].map(async () => {
        const { stdout } = await run('psql', [...defaults, '-d', identityDb, '-c', inboxStatement(1, id)], { env, timeout: 15_000 });
        return JSON.parse(stdout.trim());
      }));
      assert.equal(results[0].status, 'saved');
      assert.deepEqual(results[0], results[1]);
      assert.deepEqual(inbox(1, id), results[0]);
      assert.equal(inbox(1).unread, before - 1);
      assert.equal(inbox(1).items.find(item => item.id === id).readAt, results[0].readAt);
      assert.equal(sql(`select count(*) from latent_ops.investigation_notification_reads where event_id=substring('${id}' from 7)
        and recipient_staff_id='A' and recipient_user_id='00000000-0000-0000-0000-000000000001';`, identityDb), '1');
    });

    sql(`insert into latent_ops.escalation_policies(dataset_key,policy_id,dataset_kind,high_minutes,medium_minutes,production_approved,notification_recipient_staff_id)
      values ('rls_test','approved-fixture','operational',10,30,true,'S'),
        ('rls_test','unapproved-fixture','operational',10,30,false,'S'),
        ('rls_test','without-recipient','operational',10,30,true,null),
        ('rls_test','staff-not-supervisor','operational',10,30,true,'A');
      insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at,policy_id,assignment_deadline)
        select 'rls_test',fixture.id,'engine','Fixture ' || fixture.id,'thermal',fixture.priority,
          now()-interval '3 hours',fixture.policy,now()+fixture.relative_deadline
        from (values
          ('DEADLINE-DUE','high','approved-fixture',interval '-1 minute'),
          ('DEADLINE-FUTURE','medium','approved-fixture',interval '1 hour'),
          ('DEADLINE-CONCURRENT','medium','approved-fixture',interval '1 hour'),
          ('DEADLINE-DRAFT','high','unapproved-fixture',interval '-30 minutes'),
          ('DEADLINE-NO-RECIPIENT','high','without-recipient',interval '-30 minutes'),
          ('DEADLINE-INELIGIBLE','high','staff-not-supervisor',interval '-30 minutes'),
          ('DEADLINE-LOW','low','approved-fixture',interval '-30 minutes'),
          ('DEADLINE-ASSIGNED','high','approved-fixture',interval '-2 hours'),
          ('LIFE-TEST-NOT-ENROLLED','high','approved-fixture',interval '-30 minutes')
        ) fixture(id,priority,policy,relative_deadline);
      insert into latent_ops.investigations(dataset_key,alert_id)
        select dataset_key,alert_id from latent_ops.alerts where dataset_key='rls_test' and
          (alert_id like 'DEADLINE-%' or alert_id='LIFE-TEST-NOT-ENROLLED');
      update latent_ops.alerts set policy_id='approved-fixture', assignment_deadline=clock_timestamp()
        where dataset_key='rls_test' and alert_id='${caseA}';`, identityDb);
    assert.equal(lifecycle(3, 'DEADLINE-ASSIGNED', 0, 99, { kind: 'assign', targetStaffId: 'A' }).status, 'saved');
    assert.equal(lifecycle(3, caseA, 12, 98, { kind: 'reopen' }).status, 'saved');

    await t.test('server-time polling skips unavailable deadlines, assigned and reopened cases and delivers once under contention', async () => {
      rejectsSql(`select latent_ops.process_assignment_escalations('${ns}');`, /operational namespace/, identityDb);
      const works = await Promise.all([1,2].map(async () => {
        const { stdout } = await run('psql', [...defaults, '-d', identityDb, '-c', runner], { env, timeout: 15_000 });
        return stdout.trim();
      }));
      assert.deepEqual(works.sort(), ['0', '1']);
      assert.equal(sql(runner, identityDb), '0');
      assert.equal(sql("select string_agg(alert_id,',') from latent_ops.escalation_notifications where dataset_key='rls_test';", identityDb), 'DEADLINE-DUE');
      assert.equal(sql(`select n.recipient_staff_id||'|'||(n.created_at>=n.deadline_at)||'|'||e.origin||'|'||(e.actor_user_id is null)
        from latent_ops.escalation_notifications n join latent_ops.activity_events e using(dataset_key,alert_id)
        where n.dataset_key='rls_test' and e.kind='assignment_escalated';`, identityDb), 'S|true|system_event|true');
      assert.equal(inbox(1).items.some(item => item.kind === 'assignment_escalation'), false);
      const due = inbox(3).items.find(item => item.kind === 'assignment_escalation');
      assert.equal(due.alertId, 'DEADLINE-DUE');
      assert.ok(Date.parse(due.deadlineAt) <= Date.parse(due.createdAt));
      assert.equal(inbox(1, due.id).status, 'not_found');
      const before = inbox(3).unread;
      const read = inbox(3, due.id);
      assert.equal(read.status, 'saved');
      assert.deepEqual(inbox(3, due.id), read);
      assert.equal(inbox(3).unread, before - 1);
      assert.equal(inbox(3).items.find(item => item.id === due.id).readAt, read.readAt);
    });

    await t.test('the escalation job skips a case locked by a concurrent assignment', async () => {
      const caseId = 'DEADLINE-CONCURRENT';
      sql(`update latent_ops.alerts set assignment_deadline=clock_timestamp() where dataset_key='rls_test' and alert_id='${caseId}';`, identityDb);
      const assigning = spawn('psql', [...defaults,'-d',identityDb], { env, stdio: ['pipe','pipe','pipe'] });
      const exit = once(assigning, 'exit');
      let output = '';
      let error = '';
      assigning.stdout.setEncoding('utf8');
      assigning.stdout.on('data', chunk => { output += chunk; });
      assigning.stderr.on('data', chunk => { error += chunk; });
      const locked = once(assigning.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      assigning.stdin.write(`begin; ${commandSql(3, caseId, 0, 101, { kind: 'assign', targetStaffId: 'A' })}
`);
      try {
        await locked;
        assert.match(output, /"status": "saved"/);
        assert.equal(sql(runner, identityDb), '0');
      } finally {
        assigning.stdin.end('commit;\n');
        const [code] = await exit;
        assert.equal(code, 0, error);
      }
      assert.equal(workspaceRead(1, false, caseId).cases[0].team[0].staffId, 'A');
      assert.equal(sql(runner, identityDb), '0');
    });

    await t.test('a failing notification run cannot affect the lifecycle or leave a partial escalation', () => {
      sql(`update latent_ops.alerts set assignment_deadline=clock_timestamp() where dataset_key='rls_test' and alert_id='DEADLINE-FUTURE';
        create function public.reject_escalation_fixture() returns trigger language plpgsql
        as $$ begin raise exception 'forced escalation fixture failure'; end; $$;
        create trigger reject_escalation_fixture before insert on latent_ops.activity_events for each row
          when (new.kind='assignment_escalated') execute function public.reject_escalation_fixture();`, identityDb);
      rejectsSql(runner, /forced escalation fixture failure/, identityDb);
      assert.equal(sql("select count(*) from latent_ops.escalation_notifications where dataset_key='rls_test' and alert_id='DEADLINE-FUTURE';", identityDb), '0');
      assert.equal(lifecycle(3, 'DEADLINE-FUTURE', 0, 100, { kind: 'assign', targetStaffId: 'A' }).status, 'saved');
      assert.equal(workspaceRead(1, false, 'DEADLINE-FUTURE').cases[0].team[0].staffId, 'A');
      sql('drop trigger reject_escalation_fixture on latent_ops.activity_events; drop function public.reject_escalation_fixture();', identityDb);
      assert.equal(sql(runner, identityDb), '0');
      assert.deepEqual(workspaceRead(1, true), v1Before);
      const verifyStage5 = readFileSync(new URL('../../docs/phase4/escalation-notifications/hosted-review/verify.sql', import.meta.url), 'utf8');
      assert.match(sql(verifyStage5, identityDb), /"originalNotices": 2/);
      assert.equal(sql(`select jsonb_agg(to_jsonb(n) order by notification_id) from latent_ops.escalation_notifications n where dataset_key='${ns}';`, identityDb), v1NoticeRows);
      if (process.env.LATENT_STAGE5_BROWSER_FIXTURE) writeFileSync(process.env.LATENT_STAGE5_BROWSER_FIXTURE,
        JSON.stringify({ engineer: inbox(1), supervisor: inbox(3), engineerWorkspace: workspaceRead(1), supervisorWorkspace: workspaceRead(3) }), { mode: 0o600 });
    });
    const stage6Package = '../../docs/phase4/engineer-recommendations/hosted-review/';
    const stage6Migration = readFileSync(new URL('../../supabase/operational/008_engineer_recommendations.sql', import.meta.url), 'utf8');
    assert.equal(stage6Migration, readFileSync(new URL(stage6Package + '008_engineer_recommendations.sql', import.meta.url), 'utf8'));
    sql(stage6Migration, identityDb);
    const rankScope = 'recommendation_test';
    const rankStatement = (actor, alert, revision = 0, dataset = rankScope, expected = staff[actor]) =>
      `set role service_role; select public.latent_phase4_engineer_recommendations(
        repeat('${actor}',64),'${dataset}','${alert}','${expected}',${revision});`;
    const rank = (...args) => JSON.parse(sql(rankStatement(...args), identityDb));
    const readRankWorkspace = () => JSON.parse(sql(
      `set role service_role; select public.latent_phase4_workspace_read(repeat('3',64),'${rankScope}',false);`, identityDb));
    const readRankLifecycle = () => lifecycle(3, 'REC-TARGET', undefined, undefined, undefined, rankScope);
    let stage6Fixture;
    let operation = 200;
    function applyRank(actor, caseId, revision, command) {
      assert.deepEqual(lifecycle(actor, caseId, revision, operation++, command, rankScope),
        { status: 'saved', revision: revision + 1 });
    }

    await t.test('recommendations use verified eligibility, recorded availability, unique completions and current workload', () => {
      sql(`insert into latent_ops.datasets(key,kind) values ('${rankScope}','operational');
        insert into auth.users(id) select ('00000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(6,9) n;
        insert into latent_ops.engines values ('${rankScope}','rank-engine','registered'), ('${rankScope}','rank-fictional','fictional');
        insert into latent_ops.engineers(dataset_key,staff_id,display_name,directory_role)
          select '${rankScope}',staff_id,staff_id,role::latent_ops.engineer_role from
            (values('A','engineer'),('B','engineer'),('C','engineer'),('D','engineer'),('E','engineer'),
              ('U','engineer'),('S','supervisor'),('R','reviewer')) q(staff_id,role);
        insert into latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id,role,approval_reference)
          select '${rankScope}',staff_id,('00000000-0000-0000-0000-00000000000' || n)::uuid,role::latent_ops.engineer_role,'Local fixture'
          from (values ('A',1,'engineer'),('B',2,'engineer'),('S',3,'supervisor'),('R',4,'reviewer'),
            ('C',6,'engineer'),('D',7,'engineer'),('E',8,'engineer'),('U',9,'engineer')) q(staff_id,n,role);
        insert into latent_ops.engineer_qualifications(dataset_key,staff_id,category,dataset_kind,verified_at,authority_reference)
          select '${rankScope}',staff_id,'thermal','operational',now() +
            case when staff_id='U' then interval '1 day' else interval '0' end,'Fixture authority'
          from latent_ops.engineers where dataset_key='${rankScope}' and staff_id <> 'S';
        insert into latent_ops.engineer_profiles(dataset_key,staff_id,availability)
          values ('${rankScope}','A','available'),('${rankScope}','B','available'),('${rankScope}','C','busy'),('${rankScope}','E','unavailable');
        insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at)
          select '${rankScope}',id,engine,'Fixture ' || id,category::latent_ops.symptom,'high',now()
          from (values ('REC-TARGET','rank-engine','thermal'),('REC-UNKNOWN','rank-engine','unclassified'),
            ('REC-HISTORY-A','rank-engine','thermal'),('REC-HISTORY-B','rank-engine','thermal'),
            ('REC-WORK-A','rank-engine','thermal'),('REC-WORK-A2','rank-engine','thermal'),('REC-WORK-B','rank-engine','thermal'),
            ('REC-FICTIONAL','rank-fictional','thermal'),('REC-FIC-WORK','rank-fictional','thermal'),
            ('LIFE-TEST-REC','rank-engine','thermal')) q(id,engine,category);
        insert into latent_ops.investigations(dataset_key,alert_id)
          select dataset_key,alert_id from latent_ops.alerts where dataset_key='${rankScope}';
        insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
          select dataset_key,'LIFE-TEST-REC',staff_id,auth_user_id,'Fixture only'
          from latent_ops.account_authorizations where dataset_key='${rankScope}' and staff_id in ('S','A');`, identityDb);

      const assign = (caseId, revision, targetStaffId) => applyRank(3, caseId, revision, { kind: 'assign', targetStaffId });
      const close = (actor, caseId, revision) => {
        applyRank(actor, caseId, revision, { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified' });
        applyRank(actor, caseId, revision + 1, { kind: 'close' });
      };
      for (const [caseId, target] of [['REC-HISTORY-A','A'],['REC-HISTORY-B','B']]) {
        assign(caseId, 0, target);
        applyRank(3, caseId, 1, { kind: 'add_collaborator', targetStaffId: 'C' });
        close(target === 'A' ? 1 : 2, caseId, 2);
      }
      applyRank(3, 'REC-HISTORY-A', 4, { kind: 'reopen' });
      assign('REC-HISTORY-A', 5, 'A');
      close(1, 'REC-HISTORY-A', 6);
      assign('LIFE-TEST-REC', 0, 'A');
      close(1, 'LIFE-TEST-REC', 1);
      assign('REC-FICTIONAL', 0, 'B');
      close(2, 'REC-FICTIONAL', 1);
      for (const [caseId, target] of [['REC-WORK-A','A'],['REC-WORK-A2','A'],['REC-WORK-B','B'],['REC-FIC-WORK','B']]) {
        assign(caseId, 0, target);
      }

      const before = readRankWorkspace();
      const response = rank(3, 'REC-TARGET');
      assert.deepEqual(response.recommendations, [
        { staffId: 'B', qualification: 'thermal', availability: 'available', relevantCompletions: 1, activeCases: 1 },
        { staffId: 'A', qualification: 'thermal', availability: 'available', relevantCompletions: 1, activeCases: 2 },
        { staffId: 'C', qualification: 'thermal', availability: 'busy', relevantCompletions: 2, activeCases: 0 },
      ]);
      assert.deepEqual(readRankWorkspace(), before);
      const choices = readRankLifecycle().candidates.map(item => item.staffId);
      assert.deepEqual(choices, ['A','B','C','D','E']);
      stage6Fixture = { open: { workspace: before, control: { ...readRankLifecycle(), recommendations: response.recommendations } } };
      sql(`update latent_ops.engineer_profiles set availability='unavailable' where dataset_key='${rankScope}' and staff_id='C';`, identityDb);
      assert.deepEqual(rank(3, 'REC-TARGET').recommendations.at(-1),
        { staffId: 'D', qualification: 'thermal', availability: null, relevantCompletions: 0, activeCases: 0 });
      sql(`update latent_ops.account_authorizations set revoked_at=now() where dataset_key='${rankScope}' and staff_id='B';`, identityDb);
      assert.deepEqual(rank(3, 'REC-TARGET').recommendations.map(item => item.staffId), ['A','D']);
    });

    await t.test('recommendation access is read-only and bound to the supervisor, current assignment revision and operational case', () => {
      assert.deepEqual(rank(3, 'REC-UNKNOWN'), { status: 'available', recommendations: [] });
      for (const args of [[1,'REC-TARGET'], [4,'REC-TARGET'], [3,'REC-TARGET',1], [3,'REC-FIC-WORK'],
        [3,'LIFE-TEST-REC'], [3,'REC-WORK-A'], [3,'missing-case'], [3,'ALT-001',0,ns]]) {
        assert.deepEqual(rank(...args), { status: 'not_found' });
      }
      assert.equal(rank(5, 'REC-TARGET').status, 'unlinked');
      assert.equal(rank(3, 'REC-TARGET', 0, 'other_operational').status, 'unlinked');
      assert.equal(rank(3, 'REC-TARGET', 0, rankScope, 'A').status, 'identity_changed');
      for (const role of ['anon','authenticated']) {
        rejectsSql(rankStatement(3, 'REC-TARGET').replace('service_role', role), /permission denied/, identityDb);
      }
      assert.equal(lifecycle(3, 'REC-TARGET', 0, operation++, { kind: 'assign', targetStaffId: 'B' }, rankScope).status, 'ineligible');
      applyRank(3, 'REC-TARGET', 0, { kind: 'assign', targetStaffId: 'D' });
      assert.deepEqual(rank(3, 'REC-TARGET', 0), { status: 'not_found' });
      stage6Fixture.assigned = { workspace: readRankWorkspace(), control: readRankLifecycle() };
      assert.equal(stage6Fixture.assigned.workspace.cases.find(item => item.id === 'REC-TARGET').team[0].staffId, 'D');
      if (process.env.LATENT_STAGE6_BROWSER_FIXTURE) writeFileSync(process.env.LATENT_STAGE6_BROWSER_FIXTURE, JSON.stringify(stage6Fixture), { mode: 0o600 });
      assert.deepEqual(workspaceRead(1, true), v1Before);
      const verifyStage6 = readFileSync(new URL(stage6Package + 'verify.sql', import.meta.url), 'utf8');
      const verification = sql(verifyStage6, identityDb);
      assert.match(verification, /latent_phase4_engineer_recommendations\|t\|.*\|f\|f\|t/);
      assert.match(verification, /"escalationNotices": 2/);
    });
    await t.test('review availability and escalation runner use the existing permission boundaries', () => {
      const reviewMigration = readFileSync(new URL('../../supabase/operational/009_demo_review_controls.sql', import.meta.url), 'utf8');
      sql(reviewMigration, identityDb);
      sql(reviewMigration, identityDb);
      const verification = readFileSync(new URL('../../docs/phase4/final-refinement/hosted-review/verify.sql', import.meta.url), 'utf8');
      assert.deepEqual(sql(verification, identityDb).split('|'), ['t','t','t','t','t','t','t','48']);
      for (const role of ['anon','authenticated']) {
        rejectsSql(`set role ${role}; select public.latent_phase4_lifecycle_availability(repeat('3',64),'${rankScope}','REC-TARGET','S');`,
          /permission denied/, identityDb);
        rejectsSql(`set role ${role}; select public.latent_phase4_simulation_notifications(repeat('3',64),'phase4_development','TEST-SUP-001',null);`,
          /permission denied/, identityDb);
      }
      const demo = JSON.parse(sql("set role service_role; select public.latent_phase4_lifecycle_availability(repeat('3',64),'phase4_development','LIFE-TEST-001','TEST-SUP-001');", identityDb));
      assert.deepEqual(demo.simulationRecommendations, [], 'Missing availability must not appear as an eligible recommendation');
      sql("insert into latent_ops.engineer_profiles(dataset_key,staff_id,availability) values ('phase4_development','TEST-ENG-001','available');", identityDb);
      const available = JSON.parse(sql("set role service_role; select public.latent_phase4_lifecycle_availability(repeat('3',64),'phase4_development','LIFE-TEST-001','TEST-SUP-001');", identityDb));
      assert.deepEqual(available.simulationRecommendations, [{ staffId: 'TEST-ENG-001', specialty: 'thermal', activeCases: 0 }]);
      sql("update latent_ops.engineer_profiles set availability='unavailable' where dataset_key='phase4_development' and staff_id='TEST-ENG-001';", identityDb);
      const busy = JSON.parse(sql("set role service_role; select public.latent_phase4_lifecycle_availability(repeat('3',64),'phase4_development','LIFE-TEST-001','TEST-SUP-001');", identityDb));
      assert.equal(busy.candidates.find(item => item.staffId === 'TEST-ENG-001').availability, 'unavailable');
      assert.deepEqual(busy.simulationRecommendations, []);
      const unauthorized = JSON.parse(sql(`set role service_role; select public.latent_phase4_lifecycle_availability(repeat('5',64),'${rankScope}','REC-TARGET','X');`, identityDb));
      assert.equal(unauthorized.status, 'unlinked');
      rejectsSql('set role service_role; select latent_ops.process_demo_assignment_escalations();', /permission denied/, identityDb);
      rejectsSql('select latent_ops.process_demo_assignment_escalations();', /Only the approved Stage 5 simulation deadlines/, identityDb);
      sql(`insert into latent_ops.escalation_policies(dataset_key,policy_id,dataset_kind,high_minutes,medium_minutes,production_approved,notification_recipient_staff_id)
        values ('phase4_development','LIFE-TEST-STAGE5-POLICY','operational',60,120,true,'TEST-SUP-001');
        insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at,policy_id,assignment_deadline)
        select 'phase4_development',id,'LIFE-TEST-ENGINE','Demo deadline case','thermal','high',
          now()-interval '3 hours','LIFE-TEST-STAGE5-POLICY',now()+delay
        from (values('LIFE-TEST-004',interval '-1 hour'),('LIFE-TEST-005',interval '1 hour')) as cases(id,delay);
        insert into latent_ops.investigations(dataset_key,alert_id) values ('phase4_development','LIFE-TEST-004'),('phase4_development','LIFE-TEST-005');
        insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
        values ('phase4_development','LIFE-TEST-004','TEST-SUP-001','00000000-0000-0000-0000-000000000003','isolated fixture'),
          ('phase4_development','LIFE-TEST-005','TEST-SUP-001','00000000-0000-0000-0000-000000000003','isolated fixture');`, identityDb);
      const runDemo = 'select latent_ops.process_demo_assignment_escalations();';
      assert.equal(sql(runDemo, identityDb), '1');
      assert.equal(sql(runDemo, identityDb), '0');
      assert.equal(sql("select alert_id from latent_ops.escalation_notifications where dataset_key='phase4_development';", identityDb), 'LIFE-TEST-004');
      assert.equal(sql("select alert_id from latent_ops.activity_events where dataset_key='phase4_development' and kind='assignment_escalated';", identityDb), 'LIFE-TEST-004');
      sql(`insert into latent_ops.alerts(dataset_key,alert_id,engine_id,title,primary_category,priority,created_at,policy_id,assignment_deadline)
        values ('phase4_development','ORDINARY-REVIEW','LIFE-TEST-ENGINE','Separate operational review','thermal','medium',now()-interval '3 hours','LIFE-TEST-STAGE5-POLICY',now()-interval '2 minutes');
        insert into latent_ops.investigations(dataset_key,alert_id) values ('phase4_development','ORDINARY-REVIEW');
        insert into latent_ops.escalation_notifications(dataset_key,notification_id,alert_id,recipient_staff_id,kind,deadline_at,created_at)
        select dataset_key,'ordinary-review-1',alert_id,'TEST-SUP-001','assignment_escalation',assignment_deadline,now()
        from latent_ops.alerts where dataset_key='phase4_development' and alert_id='ORDINARY-REVIEW';`, identityDb);
      const simulationInbox = mark => JSON.parse(sql(`set role service_role;
        select public.latent_phase4_simulation_notifications(repeat('3',64),'phase4_development','TEST-SUP-001',${mark ? `'${mark}'` : 'null'});`, identityDb));
      const inboxBefore = simulationInbox();
      assert.equal(inboxBefore.status, 'available');
      assert.equal(inboxBefore.items.some(item => item.alertId === 'ORDINARY-REVIEW'), false);
      assert.equal(inboxBefore.items.some(item => item.alertId === 'LIFE-TEST-004' && item.syntheticTest), true);
      assert.equal(simulationInbox('escalation-ordinary-review-1').status, 'not_found');
      const reviewNotice = inboxBefore.items.find(item => item.alertId === 'LIFE-TEST-004');
      const savedNotice = simulationInbox(reviewNotice.id);
      assert.equal(savedNotice.status, 'saved');
      assert.deepEqual(simulationInbox(reviewNotice.id), savedNotice);
      assert.equal(simulationInbox().unread, inboxBefore.unread - 1);
      assert.equal(simulationInbox().items.find(item => item.id === reviewNotice.id).readAt, savedNotice.readAt);
      sql(`update latent_ops.alerts set policy_id='LIFE-TEST-STAGE5-POLICY', assignment_deadline=now()+interval '1 hour'
        where dataset_key='phase4_development' and alert_id='LIFE-TEST-001';`, identityDb);
      rejectsSql(runDemo, /Only the approved Stage 5 simulation deadlines/, identityDb);

      assert.deepEqual(workspaceRead(1, true), v1Before);
    });
    await t.test('reviewed six-engine simulation mapping remains isolated and ranks enrolled fictional engineers', () => {
      const before = sql(`select jsonb_build_object('cases',count(*),'closed',count(*) filter (where status='closed'))
        from latent_ops.investigations where dataset_key='latent_synthetic_v1';`, identityDb);
      const migration = readFileSync(new URL('../../supabase/operational/010_unified_university_simulation.sql', import.meta.url), 'utf8');
      sql(migration, identityDb);
      assert.equal(sql("select count(*) from latent_ops.simulation_case_mappings;", identityDb), '11');
      assert.equal(sql("select count(distinct engine_id) from latent_ops.simulation_case_mappings;", identityDb), '6');
      assert.equal(sql("select count(*) from latent_ops.evidence_observations where dataset_key='phase4_development' and alert_id like 'LIFE-TEST-ALT-%';", identityDb), '0');
      const verification = JSON.parse(sql(readFileSync(new URL('../../docs/phase4/unified-simulation/verify-010.sql', import.meta.url), 'utf8'), identityDb));
      assert.deepEqual({ v1Cases: verification.v1Cases, v1Closed: verification.v1Closed,
        v1Completions: verification.v1Completions, v1Observations: verification.v1Observations,
        v1Fd001Mappings: verification.v1Fd001Mappings, mappedCases: verification.mappedCases,
        mappedEngines: verification.mappedEngines, mappedEvidenceCopied: verification.mappedEvidenceCopied },
        { v1Cases: 48, v1Closed: 37, v1Completions: 37, v1Observations: 50,
          v1Fd001Mappings: 3, mappedCases: 11, mappedEngines: 6, mappedEvidenceCopied: 0 });
      assert.equal(verification.v1Digest && verification.mappingRls && verification.specialtyRls, true);
      assert.equal(verification.mappingDirectRead || verification.recommendationDirectExecute, false);
      assert.equal(sql(`select jsonb_build_object('cases',count(*),'closed',count(*) filter (where status='closed'))
        from latent_ops.investigations where dataset_key='latent_synthetic_v1';`, identityDb), before);
      const read = (training, id) => JSON.parse(sql(`set role service_role;
        select public.latent_phase4_workspace_read(repeat('3',64),'phase4_development',${training},'${id}');`, identityDb));
      const overlay = read(false,'LIFE-TEST-ALT-001');
      const source = read(true,'ALT-001');
      assert.equal(overlay.cases[0].sourceAlertId, 'ALT-001');
      assert.equal(overlay.cases[0].observations.length, 0);
      assert.equal(source.cases[0].observations.length, 3);
      assert.equal(overlay.cases[0].engineId, source.cases[0].engineId);
      assert.equal(read(false,'ALT-001').status, 'not_found');
      if (process.env.LATENT_UNIFIED_BROWSER_FIXTURE) {
        const all = training => JSON.parse(sql(`set role service_role;
          select public.latent_phase4_workspace_read(repeat('3',64),'phase4_development',${training},null);`, identityDb));
        const v1 = all(true);
        const operational = all(false);
        const mapping = JSON.parse(readFileSync(new URL('../../docs/phase4/unified-simulation/manifest.json', import.meta.url), 'utf8')).mapping;
        const sourceIds = new Set(mapping.map(row => row.sourceAlertId));
        const overlays = mapping.map(row => {
          const current = operational.cases.find(item => item.id === row.simulationAlertId);
          const original = v1.cases.find(item => item.id === row.sourceAlertId);
          assert.ok(current && original && current.sourceAlertId === original.id);
          return { ...current, observations: original.observations };
        });
        const combined = { ...operational, simulation: true, engines: v1.engines,
          cases: [...v1.cases.filter(item => !sourceIds.has(item.id)).map(item => ({ ...item, training: true })), ...overlays] };
        assert.equal(combined.engines.length, 6);
        assert.equal(combined.cases.length, 48);
        writeFileSync(process.env.LATENT_UNIFIED_BROWSER_FIXTURE, JSON.stringify(combined), { mode: 0o600 });
      }
      for (const role of ['anon','authenticated']) rejectsSql(`set role ${role}; select * from latent_ops.simulation_case_mappings;`,
        /permission denied/, identityDb);
      sql(`insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
        insert into public.latent_evaluator_sessions(evaluator_id,token_hash,expires_at)
          values ('11111111-1111-4111-8111-111111111111',repeat('8',64),now()+interval '1 hour');
        insert into latent_ops.account_authorizations(dataset_key,staff_id,auth_user_id,role,approval_reference)
          values ('phase4_development','SIM-ENG-002','11111111-1111-4111-8111-111111111111','engineer','local simulation fixture');
        insert into latent_ops.lifecycle_test_authorizations(dataset_key,alert_id,staff_id,auth_user_id,approval_reference)
          values ('phase4_development','LIFE-TEST-ALT-001','SIM-ENG-002','11111111-1111-4111-8111-111111111111','local simulation fixture');
        update latent_ops.engineer_profiles set availability='available'
          where dataset_key='phase4_development' and staff_id='TEST-ENG-001';`, identityDb);
      const legacyAssignment = JSON.parse(sql(`set role service_role;
        select public.latent_phase4_investigation_lifecycle(repeat('3',64),'phase4_development',
          'LIFE-TEST-001','TEST-SUP-001',0,'11111111-1111-4111-8111-111111111119',
          '{"kind":"assign","targetStaffId":"TEST-ENG-001"}'::jsonb);`, identityDb));
      assert.equal(legacyAssignment.status, 'saved');
      const ranked = JSON.parse(sql(`set role service_role;
        select public.latent_phase4_lifecycle_availability(repeat('3',64),'phase4_development','LIFE-TEST-ALT-001','TEST-SUP-001');`, identityDb));
      assert.equal(ranked.status, 'available');
      assert.deepEqual(ranked.simulationRecommendations.map(row => row.staffId), ['SIM-ENG-002','TEST-ENG-001']);
      assert.ok(ranked.simulationRecommendations.every(row => row.specialty === 'thermal' && row.relevantCompletions === 0));
      assert.ok(ranked.simulationRecommendations.find(row => row.staffId === 'TEST-ENG-001').activeCases > 0);
      sql(readFileSync(new URL('../../docs/phase4/release-review/proposed-mapped-workload.sql', import.meta.url), 'utf8'), identityDb);
      const scopedRank = JSON.parse(sql(`set role service_role;
        select public.latent_phase4_lifecycle_availability(repeat('3',64),'phase4_development','LIFE-TEST-ALT-001','TEST-SUP-001');`, identityDb));
      assert.deepEqual(scopedRank.simulationRecommendations.map(row => row.activeCases), [0, 0]);
      rejectsSql(`set role authenticated; select public.latent_phase4_lifecycle_availability(
        repeat('3',64),'phase4_development','LIFE-TEST-ALT-001','TEST-SUP-001');`, /permission denied/, identityDb);
      const assigned = JSON.parse(sql(`set role service_role;
        select public.latent_phase4_investigation_lifecycle(repeat('3',64),'phase4_development',
          'LIFE-TEST-ALT-001','TEST-SUP-001',0,'11111111-1111-4111-8111-111111111112',
          '{"kind":"assign","targetStaffId":"TEST-ENG-001"}'::jsonb);`, identityDb));
      assert.equal(assigned.status, 'saved');
      const feed = JSON.parse(sql(`set role service_role;
        select public.latent_phase4_simulation_notifications(repeat('1',64),
          'phase4_development','TEST-ENG-001',null);`, identityDb));
      assert.equal(feed.status, 'available');
      assert.ok(feed.items.some(item => item.alertId === 'LIFE-TEST-ALT-001' && item.syntheticTest));
      const mutate = (token, expected, revision, id, command) => JSON.parse(sql(`set role service_role;
        select public.latent_phase4_investigation_lifecycle(repeat('${token}',64),'phase4_development',
          'LIFE-TEST-ALT-001','${expected}',${revision},'11111111-1111-4111-8111-${String(id).padStart(12,'0')}',
          '${JSON.stringify(command)}'::jsonb);`, identityDb));
      assert.equal(mutate(3,'TEST-SUP-001',1,201,{ kind: 'add_collaborator', targetStaffId: 'SIM-ENG-002' }).status, 'saved');
      assert.equal(mutate(3,'TEST-SUP-001',2,202,{ kind: 'transfer_lead', targetStaffId: 'SIM-ENG-002' }).status, 'saved');
      assert.equal(mutate(8,'SIM-ENG-002',3,203,{ kind: 'record_inspection',
        finding: 'further_inspection_required', verification: 'not_verified' }).status, 'saved');
      assert.equal(mutate(8,'SIM-ENG-002',4,204,{ kind: 'close' }).status, 'saved');
      assert.equal(mutate(3,'TEST-SUP-001',5,205,{ kind: 'reopen' }).status, 'saved');
      assert.equal(mutate(3,'TEST-SUP-001',6,206,{ kind: 'assign', targetStaffId: 'SIM-ENG-002' }).status, 'saved');
      assert.equal(mutate(8,'SIM-ENG-002',7,207,{ kind: 'record_inspection',
        finding: 'symptom_not_reproduced', verification: 'not_verified' }).status, 'saved');
      assert.equal(mutate(8,'SIM-ENG-002',8,208,{ kind: 'close' }).status, 'saved');
      assert.equal(sql(`select lifecycle_revision || '|' || status || '|' ||
        (select count(*) from latent_ops.completion_snapshots s
          where (s.dataset_key,s.alert_id)=(i.dataset_key,i.alert_id))
        from latent_ops.investigations i where dataset_key='phase4_development'
          and alert_id='LIFE-TEST-ALT-001';`, identityDb), '9|closed|2');
      assert.equal(mutate(8,'SIM-ENG-002',8,209,{ kind: 'reopen' }).status, 'conflict');
      assert.equal(sql(`select count(*) from latent_ops.activity_events
        where dataset_key='latent_synthetic_v1';`, identityDb), '181');
    });
    await t.test('UX monitoring migration aggregates only saved authorized episodes for supervisors', () => {
      sql(readFileSync(new URL('../../supabase/operational/011_ux_monitoring.sql', import.meta.url), 'utf8'), identityDb);
      const event = (minute, page, category, observed, status = 'shown') =>
        `jsonb_build_object('timestamp',current_date::text||'T00:${minute}:00Z','page','${page}',
          'category','${category}','observed','${observed}','status','${status}')`;
      const validation = event('00','dashboard','Validation','Saved form correction');
      const contrast = event('01','dashboard','Accessibility','Automatic contrast after repeated form errors');
      const navigation = event('02','alert-details','Navigation','Saved navigation');
      sql(`insert into public.ux_event_batches(session_id,entries)
        select storage_scope,jsonb_build_array(${validation},${validation},${contrast},${navigation})
        from public.latent_evaluator_sessions where token_hash=repeat('3',64);
        insert into public.ux_event_batches(session_id,entries)
        select storage_scope,jsonb_build_array(${validation})
        from public.latent_evaluator_sessions where token_hash=repeat('3',64);
        insert into public.ux_event_batches(session_id,entries)
        select storage_scope,jsonb_build_array(${event('03','engine-details','Hesitation','Saved hesitation')})
        from public.latent_evaluator_sessions where token_hash=repeat('1',64);
        insert into public.ux_event_batches(session_id,entries)
        select storage_scope,jsonb_build_array(${event('04','dashboard','Navigation','Unlinked account')})
        from public.latent_evaluator_sessions where token_hash=repeat('5',64);
        insert into public.ux_event_batches(session_id,entries,created_at)
        select storage_scope,jsonb_build_array(${event('05','dashboard','Navigation','Expired receipt')}),now()-interval '31 days'
        from public.latent_evaluator_sessions where token_hash=repeat('3',64);`, identityDb);
      const monitor = (actor, expected = 'TEST-SUP-001', dataset = 'phase4_development') => JSON.parse(sql(`set role service_role;
        select public.latent_phase4_ux_monitoring(repeat('${actor}',64),'${dataset}','${expected}');`, identityDb));
      assert.deepEqual(monitor(3), { status: 'available', windowDays: 30, accounts: 2,
        events: 4, repeatedErrors: 1, hesitation: 1, guidance: 3, contrast: 1, unclassifiedAccessibility: 0 });
      assert.equal(monitor(3,'TEST-ENG-001').status, 'identity_changed');
      assert.equal(monitor(1,'TEST-ENG-001').status, 'forbidden');
      assert.equal(monitor(5).status, 'unlinked');
      assert.equal(monitor(3,'TEST-SUP-001','latent_synthetic_v1').status, 'not_found');
      assert.doesNotMatch(JSON.stringify(monitor(3)), /Saved form correction|token_hash|session_id|storage_scope/);
      for (const role of ['anon','authenticated']) {
        rejectsSql(`set role ${role}; select public.latent_phase4_ux_monitoring(repeat('3',64),'phase4_development','TEST-SUP-001');`,
          /permission denied/, identityDb);
        rejectsSql(`set role ${role}; select * from public.ux_event_batches;`, /permission denied/, identityDb);
      }
      sql(`update latent_ops.account_authorizations set revoked_at=now()
        where dataset_key='phase4_development' and staff_id='TEST-ENG-001';`, identityDb);
      assert.deepEqual({ accounts: monitor(3).accounts, events: monitor(3).events }, { accounts: 1, events: 3 });
      sql(`update latent_ops.account_authorizations set revoked_at=null
        where dataset_key='phase4_development' and staff_id='TEST-ENG-001';`, identityDb);
      assert.equal(monitor(3).events, 4);
      assert.equal(sql(`select count(*) from latent_ops.investigations where dataset_key='latent_synthetic_v1';`, identityDb), '48');
    });
    await t.test('proposed directory email repair uses only the two confirmed existing Phase 4 links', () => {
      const patch = readFileSync(new URL('../../docs/phase4/release-review/proposed-profile-email.sql', import.meta.url), 'utf8');
      sql(`alter table auth.users add column email text, add column email_confirmed_at timestamptz;
        update auth.users u set email=case a.staff_id when 'TEST-ENG-001' then 'engineer01@latent.example' else 'supervisor01@latent.example' end
        from latent_ops.account_authorizations a where u.id=a.auth_user_id and a.dataset_key='phase4_development'
          and a.staff_id in ('TEST-ENG-001','TEST-SUP-001');`, identityDb);
      rejectsSql(patch, /Expected exactly two confirmed/, identityDb);
      sql("update auth.users set email_confirmed_at=now() where email is not null;", identityDb);
      sql(patch, identityDb);
      sql(patch, identityDb);
      assert.equal(sql(`select count(*) from latent_ops.engineers e
        join latent_ops.account_authorizations a using(dataset_key,staff_id)
        join auth.users u on u.id=a.auth_user_id where e.dataset_key='phase4_development'
          and e.staff_id in ('TEST-ENG-001','TEST-SUP-001') and e.organization_email=u.email;`, identityDb), '2');
    });
    await t.test('disabling, revoking, expiring or ending a session blocks identity and every write', () => {
      sql(`update auth.users set banned_until=now()+interval '1 day' where right(id::text,1)='1';
        update latent_ops.account_authorizations set revoked_at=now() where dataset_key='rls_test' and staff_id='B';
        update public.latent_evaluator_sessions set expires_at=now()-interval '1 minute' where token_hash=repeat('3',64);
        select public.latent_use_session(repeat('4',64),'end');`, identityDb);
      const states = ['disabled', 'unauthorized', 'expired', 'expired', 'unlinked'];
      for (const [index, status] of states.entries()) {
        const actor = index + 1;
        assert.equal(rpc('identity', actor).status, status);
        assert.equal(updateProfile(actor, 'A', { availability: 'available' }).status, status);
        assert.equal(rpc('case_access', actor, ",'case1'").status, status);
        assert.equal(lifecycle(actor, caseA, 13, 56, { kind: 'reopen' }).status, status);
        assert.equal(inbox(actor).status, status);
      }
      assert.equal(sql(asRole(1, 'select count(*) from latent_ops.investigations;'), identityDb), '0');
      assert.equal(sql(asRole(2, 'select count(*) from latent_ops.investigations;'), identityDb), '0');
      rejectsSql(asRole(3, "select * from latent_ops.phase4_current_grant('rls_test');"), /permission denied/, identityDb);
    });
  } finally {
    for (const name of created) sql(`drop database ${name};`, 'postgres');
  }
});
