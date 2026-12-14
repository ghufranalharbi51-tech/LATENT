import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readEngineerRecommendations } from '../shared/engineer-recommendations.ts';
import { notificationsPath, readNotificationFeed } from '../shared/notifications.ts';
import { createVercelApi } from '../server/vercel-api.ts';
import { profileContext, profileContextHeader } from '../shared/identity-contract.ts';
import { activeSession, evaluatorCookie, evaluatorHash, evaluatorId, sessionEnv } from './evaluator-fixture.mjs';
import { fixtureWorkspace, trainingSnapshot } from './workspace-fixture.mjs';

const origin = 'https://phase4.example.test';
const project = 'phase4'.padEnd(20, '0');
const dataset = 'development_identity';
const env = {
  ...sessionEnv,
  LATENT_PHASE4_MODE: 'operational',
  LATENT_PHASE4_PROJECT_REF: project,
  LATENT_PHASE3_PROJECT_REF: 'phase3'.padEnd(20, '0'),
  LATENT_PHASE4_AUTH_KEY: 'sb_publishable_phase4_fixture',
  LATENT_PHASE4_SECRET_KEY: 'sb_secret_phase4_fixture',
  LATENT_PHASE4_DATASET: dataset,
};
const defaultProfile = {
  datasetKey: dataset, staffId: 'TEST-001', name: 'Verified Fixture Engineer', role: 'engineer',
  organizationEmail: null, workPhone: null, availability: 'available', extension: null,
  jobTitle: 'Engine Engineer', specialization: null, qualifications: ['thermal'],
};
const nextId = '2a9ed218-1c44-4512-b89e-7585e46dd646';

function setup(t, options = {}) {
  const sessions = new Map([[evaluatorHash, evaluatorId]]);
  const calls = [];
  const scope = options.source === 'integrated-simulation' ? 'phase4_development' : dataset;
  let profile = { ...defaultProfile, datasetKey: scope, ...options.profile };
  const providerToken = 'synthetic-provider-token';
  t.mock.method(globalThis, 'fetch', async (resource, request) => {
    const url = new URL(resource);
    assert.equal(url.origin, 'https://' + project + '.supabase.co');
    const endpoint = url.pathname.split('/').pop();
    const payload = JSON.parse(request.body);
    const auth = endpoint === 'token';
    assert.equal(request.headers.apikey, auth ? env.LATENT_PHASE4_AUTH_KEY : env.LATENT_PHASE4_SECRET_KEY);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.redirect, url.pathname === '/rest/v1/ux_event_batches' ? 'manual' : 'error');
    calls.push({ endpoint, payload });
    if (endpoint === 'ux_event_batches') {
      assert.equal(url.pathname, '/rest/v1/ux_event_batches');
      return new Response(null, { status: 201 });
    }
    if (auth) {
      assert.equal(url.searchParams.get('grant_type'), 'password');
      return Response.json({ access_token: providerToken, user: { id: nextId, user_metadata: { full_name: profile.name } } });
    }
    const token = payload.p_token_hash;
    assert.match(token, /^[a-f0-9]{64}$/);
    if (endpoint === 'latent_start_session') {
      assert.equal(payload.p_evaluator_id, nextId);
      sessions.set(token, nextId);
      return Response.json(activeSession().expiresAt);
    }
    if (endpoint === 'latent_use_session') {
      const evaluatorId = sessions.get(token);
      if (payload.p_operation === 'end') {
        sessions.delete(token);
        return Response.json(null);
      }
      return Response.json(evaluatorId ? { ...activeSession(), evaluatorId,
        ...(options.expired && { expiresAt: '2025-01-01T00:00:00.000Z' }) } : null);
    }
    assert.equal(payload.p_dataset, scope);
    if (!sessions.has(token)) return Response.json({ status: 'expired' });
    if (options.serviceFailure) return new Response(null, { status: 503 });
    if (endpoint === 'latent_phase4_identity') {
      if (sessions.get(token) === nextId) return Response.json({ status: 'unlinked' });
      return Response.json(options.status ? { status: options.status } : { status: 'authorized', profile });
    }
    if (endpoint === 'latent_phase4_update_profile') {
      assert.equal(payload.p_expected_staff, profile.staffId);
      profile = { ...profile, ...payload.p_changes };
      return Response.json({ status: 'authorized', profile });
    }
    if (endpoint === 'latent_phase4_case_access') {
      return Response.json(payload.p_case_id === 'case-own'
        ? { status: 'authorized', alertId: 'case-own', caseRole: 'lead' } : { status: 'not_found' });
    }
    if (endpoint === 'latent_phase4_workspace_read') {
      if (options.source !== 'integrated-simulation') assert.equal(payload.p_training, options.source === 'synthetic-v1');
      if (options.workspaceDenied) return Response.json({ status: 'forbidden' });
      const data = payload.p_training ? trainingSnapshot()
        : { ...fixtureWorkspace, provenance: { ...fixtureWorkspace.provenance, datasetKey: scope } };
      if (options.source === 'integrated-simulation' && payload.p_training && options.simulationEngine === 'mapped') {
        data.cases[0].observations.push(
          { ...data.cases[0].observations[0], id: 'E-2' },
          { ...data.cases[0].observations[0], id: 'E-3' });
      }
      if (options.source === 'integrated-simulation' && !payload.p_training) {
        const mapped = options.simulationEngine === 'mapped';
        const syntheticEngine = options.simulationEngine === 'registered' || mapped ? 'ENG-001' : 'LIFE-TEST-ENGINE';
        data.engines = [{ id: syntheticEngine, identity: options.simulationEngine === 'registered' ? 'registered' : 'fictional', benchmark: null }];
        data.cases = [{ ...data.cases[0], id: mapped ? 'LIFE-TEST-ALT-001' : 'LIFE-TEST-001',
          ...(mapped && { sourceAlertId: 'ALT-001' }), engineId: syntheticEngine, title: 'Enrolled fictional case' }];
      }
      if (payload.p_case_id === null) return Response.json(data);
      const cases = data.cases.filter(item => item.id === payload.p_case_id);
      return Response.json(cases.length ? { ...data, cases } : { status: 'not_found' });
    }
    if (endpoint === 'latent_phase4_investigation_lifecycle') {
      assert.equal(payload.p_expected_staff, profile.staffId);
      if (options.lifecycleResult) return Response.json(options.lifecycleResult);
      if (payload.p_revision !== undefined) return Response.json({ status: 'saved', revision: payload.p_revision + 1 });
      return Response.json({ status: 'available', revision: 4, actions: ['transfer_lead'], candidates: [], inspections: [] });
    }
    if (endpoint === 'latent_phase4_notifications' || endpoint === 'latent_phase4_simulation_notifications') {
      assert.equal(payload.p_expected_staff, profile.staffId);
      if (options.notificationResult) return Response.json(options.notificationResult);
      return Response.json(payload.p_mark_read === null
        ? { status: 'available', unread: 1, items: [notification] }
        : { status: 'saved', readAt: noticeTime });
    }
    if (endpoint === 'latent_phase4_ux_monitoring') {
      assert.equal(payload.p_expected_staff, profile.staffId);
      return Response.json(options.monitoringResult ?? {status:'available',windowDays:30,accounts:2,events:5,
        repeatedErrors:1,hesitation:1,guidance:3,contrast:1,unclassifiedAccessibility:1,privateText:'must not leak'});
    }
    if (endpoint === 'latent_phase4_engineer_recommendations') {
      assert.equal(payload.p_expected_staff, profile.staffId);
      if (options.recommendationFailure) return new Response(null, { status: 503 });
      return Response.json(options.recommendationResult ?? { status: 'available', recommendations: [recommendation] });
    }
    assert.fail('Unrecognized endpoint');
  });
  return { handle: createVercelApi({ ...env, LATENT_PHASE4_WORKSPACE_SOURCE: options.source, LATENT_PHASE4_DATASET: scope,
    LATENT_PHASE4_INVESTIGATION_LIFECYCLE: options.lifecycle,
    LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS: options.notifications,
    LATENT_PHASE4_ENGINEER_RECOMMENDATIONS: options.recommendations }), calls, providerToken };
}

const profilePath = '/api/engineer-profile';
const casePath = '/api/operational-case';
function request(method, path, body, headers = {}) {
  return new Request(origin + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      origin, cookie: evaluatorCookie, ...(body !== undefined && { 'content-type': 'application/json' }), ...headers,
    },
  });
}

const appearance = { [profileContextHeader]: profileContext(defaultProfile) };

test('Phase 4 refuses an invalid dedicated project before invoking upstream services', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('No upstream call is allowed'));
  for (const override of [
    { LATENT_PHASE4_PROJECT_REF: env.LATENT_PHASE3_PROJECT_REF },
    { SUPABASE_URL: 'https://' + project + '.supabase.co' },
    { LATENT_PHASE4_SECRET_KEY: sessionEnv.SUPABASE_SECRET_KEY },
    { LATENT_PHASE4_AUTH_KEY: sessionEnv.SUPABASE_AUTH_KEY },
    { LATENT_PHASE4_DATASET: '' },
    { LATENT_PHASE3_PROJECT_REF: '' },
    { LATENT_PHASE4_MODE: 'invalid' },
  ]) {
    const response = await createVercelApi({ ...env, ...override })(request('GET', '/api/session'));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 'session_unavailable' });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('session restores verified identity and switches accounts by revoking the old cookie proof', async t => {
  const { handle, calls, providerToken } = setup(t);
  const active = await handle(request('GET', '/api/session'));
  assert.equal(active.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await active.json()).identity, { status: 'authorized', profile: defaultProfile });
  calls.length = 0;

  const login = await handle(request('POST', '/api/session', { email: 'new@example.test', password: 'fixture-only' }));
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^__Host-latent_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=7200$/);
  const nextCookie = cookie.split(';')[0];
  const hash = createHash('sha256').update(nextCookie.split('=')[1]).digest('hex');
  const publicResponse = await login.json();
  assert.deepEqual(publicResponse.identity, { status: 'unlinked' });
  assert.ok(!JSON.stringify(publicResponse).includes(providerToken));
  assert.deepEqual(calls.slice(1), [
    { endpoint: 'latent_use_session', payload: { p_token_hash: evaluatorHash, p_operation: 'end' } },
    { endpoint: 'latent_start_session', payload: { p_evaluator_id: nextId, p_token_hash: hash } },
    { endpoint: 'latent_phase4_identity', payload: { p_dataset: dataset, p_token_hash: hash } },
  ]);
  assert.equal((await handle(request('GET', profilePath))).status, 401);
  assert.equal((await handle(request('GET', profilePath, undefined, { cookie: nextCookie }))).status, 403);
  const out = await handle(request('DELETE', '/api/session', undefined, { cookie: nextCookie }));
  assert.match(out.headers.get('set-cookie'), /Max-Age=0$/);
  assert.equal((await handle(request('GET', '/api/session', undefined, { cookie: nextCookie }))).status, 401);
});

test('profile endpoints restrict writes to the current account and validated personal fields', async t => {
  const { handle, calls } = setup(t);
  for (const [method, route, input, headers, status] of [
    ['GET', profilePath, undefined, { cookie: '' }, 401],
    ['GET', profilePath + '?staffId=TEST-002', undefined, {}, 400],
    ['PATCH', profilePath, { availability: 'busy' }, {}, 409],
    ['PATCH', profilePath, { availability: 'busy' }, { [profileContextHeader]: dataset + '/TEST-002' }, 409],
    ['PATCH', profilePath, { role: 'supervisor' }, appearance, 400],
    ['PATCH', profilePath, { jobTitle: 'Supervisor' }, appearance, 400],
    ['PATCH', profilePath, { name: 'Another Example' }, appearance, 400],
    ['PATCH', profilePath, { organizationEmail: 'other@example.test' }, appearance, 400],
    ['PATCH', profilePath, { email: 'other@example.test', workPhone: '+12125550101' }, appearance, 400],
    ['PATCH', profilePath, { staffId: 'TEST-002', availability: 'busy' }, appearance, 400],
    ['PATCH', profilePath, { qualifications: ['thermal'] }, appearance, 400],
    ['PATCH', profilePath, { photoUrl: 'https://example.test/photo.jpg' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '555' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '+85677373937938' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '+999123456789' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '+96650123456' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '+966966501234567' }, appearance, 400],
    ['PATCH', profilePath, { workPhone: '+9660501234567' }, appearance, 400],
    ['PATCH', profilePath, { availability: null }, appearance, 400],
    ['PATCH', profilePath, { availability: 'busy' }, { ...appearance, origin: 'https://other.example.test' }, 403],
  ]) {
    assert.equal((await handle(request(method, route, input, headers))).status, status);
  }
  assert.ok(!calls.some(call => call.endpoint === 'latent_phase4_update_profile'));
  const update = await handle(request('PATCH', profilePath, { workPhone: ' +١ (۲۱۲) ٥٥٥-۰۱۰۱ ', availability: 'busy' }, appearance));
  assert.deepEqual((await update.json()).profile, { ...defaultProfile, workPhone: '+12125550101', availability: 'busy' });
  assert.equal((await (await handle(request('GET', profilePath))).json()).profile.availability, 'busy');
  assert.equal((await handle(request('PATCH', profilePath, { workPhone: null }, appearance))).status, 200);
});

for (const [label, options, status] of [
  ['unlinked', { status: 'unlinked' }, 403],
  ['revoked', { status: 'unauthorized' }, 403],
  ['disabled', { status: 'disabled' }, 403],
  ['expired', { expired: true }, 401],
  ['identity service outage', { serviceFailure: true }, 503],
]) {
  test(label + ' accounts cannot call protected APIs or bypass the UI gate', async t => {
    const { handle, calls } = setup(t, options);
    for (const [method, path, body] of [
      ['GET', profilePath],
      ['PATCH', profilePath, { availability: 'busy' }],
      ['GET', casePath + '?alert=case-own'],
      ['GET', '/api/workspace-data'],
      ['GET', '/api/ux-log'],
      ['POST', '/api/maintenance-analysis', { engineId: 'ENG-001', proposal: 'Inspect EGT sensor' }],
    ]) {
      assert.equal((await handle(request(method, path, body, appearance))).status, status);
    }
    assert.ok(!calls.some(call => ['latent_phase4_update_profile', 'latent_phase4_case_access'].includes(call.endpoint)));
  });
}

test('case access denies identifier guessing and returns a per-case role only for authorized records', async t => {
  const { handle } = setup(t, { profile: { role: 'reviewer' } });
  assert.equal((await handle(request('PATCH', profilePath, { availability: 'busy' }, appearance))).status, 403);
  const pass = await handle(request('GET', casePath + '?alert=case-own'));
  assert.deepEqual(await pass.json(), { alertId: 'case-own', caseRole: 'lead' });
  for (const route of ['?alert=another-case', '?alert=missing']) {
    const response = await handle(request('GET', casePath + route));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { code: 'not_found' });
  }
  const ambiguous = await handle(request('GET', casePath + '?alert=case-own&dataset=another'));
  assert.equal(ambiguous.status, 400);
});

test('workspace API takes the server-configured source and refuses scope selection and mutations', async t => {
  const { handle, calls } = setup(t, { source: 'synthetic-v1' });
  const path = '/api/workspace-data';
  const response = await handle(request('GET', path));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).provenance.kind, 'synthetic_training');
  assert.equal((await handle(request('GET', path + '?dataset=an_attempt'))).status, 400);
  assert.equal((await handle(request('PATCH', path, { caseStatus: 'closed' }))).status, 405);
  assert.equal((await handle(request('GET', path + '?alert=ALT-001'))).status, 200);
  for (const id of ['outside_scope', 'unknown']) {
    const denied = await handle(request('GET', path + '?alert=' + id));
    assert.equal(denied.status, 404);
    assert.deepEqual(await denied.json(), { code: 'not_found' });
  }
  assert.equal(calls.filter(call => call.endpoint === 'latent_phase4_workspace_read').length, 4);
});

test('a missing training grant never falls back to operational or illustrative records', async t => {
  const { handle, calls } = setup(t, { source: 'synthetic-v1', workspaceDenied: true });
  const response = await handle(request('GET', '/api/workspace-data'));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { code: 'access_denied' });
  assert.equal(calls.filter(call => call.endpoint === 'latent_phase4_workspace_read').length, 1);
});

const lifecyclePath = '/api/investigation-lifecycle';
const lifecycleInput = {
  alertId: 'LIFE-TEST-001', revision: 4, operationId: 'b7d4c86e-3416-4b38-a5e6-994509a10aa1',
  command: { kind: 'transfer_lead', targetStaffId: 'STAFF-CANDIDATE' },
};
test('lifecycle API derives session scope and supplies a revision and stable operation key to the RPC', async t => {
  const { handle, calls } = setup(t, { source: 'operational', lifecycle: 'enabled' });
  const current = await handle(request('GET', lifecyclePath + '?alert=LIFE-TEST-001'));
  assert.deepEqual(await current.json(), { revision: 4, actions: ['transfer_lead'], candidates: [], inspections: [] });
  const saved = await handle(request('POST', lifecyclePath, lifecycleInput, appearance));
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { revision: 5 });
  assert.deepEqual(calls.at(-1).payload, {
    p_token_hash: evaluatorHash, p_dataset: dataset, p_expected_staff: defaultProfile.staffId,
    p_case_id: lifecycleInput.alertId, p_revision: lifecycleInput.revision,
    p_operation_id: lifecycleInput.operationId, p_command: lifecycleInput.command,
  });
});

test('lifecycle API rejects arbitrary scope, invalid commands, and a stale signed-in context', async t => {
  const { handle, calls } = setup(t, { lifecycle: 'enabled' });
  for (const body of [
    { ...lifecycleInput, dataset: 'latent_synthetic_v1' },
    { ...lifecycleInput, operationId: 'invalid' },
    { ...lifecycleInput, revision: -1 },
    { ...lifecycleInput, command: { ...lifecycleInput.command, actorStaffId: 'someone-else' } },
    { ...lifecycleInput, command: { kind: 'set_closed' } },
    { ...lifecycleInput, command: { kind: 'record_inspection', finding: 'unsure', verification: 'not_verified', rootCause: 'invalid\u0001' } },
  ]) assert.equal((await handle(request('POST', lifecyclePath, body, appearance))).status, 400);
  assert.equal((await handle(request('POST', lifecyclePath, lifecycleInput))).status, 409);
  assert.equal((await handle(request('POST', lifecyclePath, lifecycleInput, { ...appearance, cookie: '' }))).status, 401);
  assert.equal((await handle(request('POST', lifecyclePath, lifecycleInput, { ...appearance, origin: 'https://foreign.example.test' }))).status, 403);
  assert.equal((await handle(request('GET', lifecyclePath + '?dataset=latent_synthetic_v1'))).status, 400);
  assert.equal(calls.filter(call => call.endpoint === 'latent_phase4_investigation_lifecycle').length, 0);
});

for (const [name, options] of Object.entries({
  'disabled': { source: 'operational' }, 'training': { source: 'synthetic-v1', lifecycle: 'enabled' },
})) test(`lifecycle ${name} runtime fails closed before contacting Supabase`, async t => {
  const { handle, calls } = setup(t, options);
  assert.equal((await handle(request('GET', lifecyclePath + '?alert=LIFE-TEST-001'))).status, 404);
  assert.equal((await handle(request('POST', lifecyclePath, lifecycleInput, appearance))).status, 404);
  assert.deepEqual(calls, []);
});

for (const [status, http] of [['not_found', 404], ['conflict', 409], ['invalid_inspection', 400],
  ['forbidden', 403], ['ineligible', 403], ['unexpected_upstream_response', 503]]) {
  test(`lifecycle reports database result ${status} to the authenticated client`, async t => {
    const { handle } = setup(t, { lifecycle: 'enabled', lifecycleResult: { status } });
    assert.equal((await handle(request('POST', lifecyclePath, lifecycleInput, appearance))).status, http);
  });
}

test('direct lifecycle requests from an unlinked account never reach the mutation RPC', async t => {
  const { handle, calls } = setup(t, { lifecycle: 'enabled', status: 'unlinked' });
  for (const [method, path, body] of [
    ['GET', lifecyclePath + '?alert=LIFE-TEST-001'], ['POST', lifecyclePath, lifecycleInput],
  ]) {
    const denied = await handle(request(method, path, body, appearance));
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { code: 'access_denied' });
  }
  assert.equal(calls.some(call => call.endpoint === 'latent_phase4_investigation_lifecycle'), false);
});

test('direct lifecycle requests hide the existence of a missing or inaccessible case', async t => {
  const { handle } = setup(t, { lifecycle: 'enabled', lifecycleResult: { status: 'not_found' } });
  for (const alertId of ['LIFE-TEST-001', 'missing-case']) {
    const response = await handle(request('GET', lifecyclePath + '?alert=' + alertId));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { code: 'not_found' });
  }
});

const noticeTime = '2026-12-07T12:00:00Z';
const notification = {
  id: 'event-01234567-89ab-4cde-8000-0123456789ab', kind: 'ownership_assigned', createdAt: noticeTime,
  readAt: null, alertId: 'ALT-001', title: 'Fixture investigation', actorName: 'Supervisor Fixture',
  deadlineAt: null, syntheticTest: false,
};

test('notification endpoint supplies verified scope and accepts only a read receipt for the signed-in account', async t => {
  const { handle, calls } = setup(t, { notifications: 'enabled' });
  const response = await handle(request('GET', notificationsPath, undefined, appearance));
  assert.deepEqual(await response.json(), { unread: 1, items: [notification] });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const saved = await handle(request('PATCH', notificationsPath, { id: notification.id }, appearance));
  assert.deepEqual(await saved.json(), { readAt: noticeTime });
  const delivered = calls.filter(call => call.endpoint === 'latent_phase4_notifications');
  assert.deepEqual(delivered.map(call => call.payload), [null, notification.id].map(id => ({
    p_expected_staff: defaultProfile.staffId, p_dataset: dataset, p_token_hash: evaluatorHash, p_mark_read: id,
  })));
});

test('notification endpoint rejects unauthorized origins and caller-controlled scope, recipient or read timestamp', async t => {
  const { handle, calls } = setup(t, { notifications: 'enabled' });
  assert.equal((await handle(request('GET', notificationsPath, undefined, { ...appearance, cookie: '' }))).status, 401);
  assert.equal((await handle(request('GET', notificationsPath))).status, 409);
  assert.equal((await handle(request('GET', notificationsPath + '?recipient=another', undefined, appearance))).status, 400);
  assert.equal((await handle(request('PATCH', notificationsPath, { id: notification.id }, { ...appearance, origin: 'https://foreign.example.test' }))).status, 403);
  for (const extra of [{ staffId: 'another' }, { dataset: 'latent_synthetic_v1' }, { readAt: noticeTime }]) {
    assert.equal((await handle(request('PATCH', notificationsPath, { id: notification.id, ...extra }, appearance))).status, 400);
  }
  assert.equal((await handle(request('PATCH', notificationsPath, { id: 'unsupported-id' }, appearance))).status, 400);
  assert.equal((await handle(request('POST', notificationsPath, { id: notification.id }, appearance))).status, 405);
  assert.equal(calls.some(call => call.endpoint === 'latent_phase4_notifications'), false);
});

test('notification endpoint blocks the training runtime before contacting the service', async t => {
  const { handle, calls } = setup(t, { source: 'synthetic-v1', notifications: 'enabled' });
  assert.equal((await handle(request('GET', notificationsPath, undefined, appearance))).status, 404);
  assert.equal((await handle(request('PATCH', notificationsPath, { id: notification.id }, appearance))).status, 404);
  assert.deepEqual(calls, []);
});

test('notification endpoint requires an active linked identity and hides unavailable receipt IDs', async t => {
  const { handle, calls } = setup(t, { notifications: 'enabled', status: 'unlinked' });
  const denied = await handle(request('PATCH', notificationsPath, { id: notification.id }, appearance));
  assert.deepEqual([denied.status, await denied.json()], [403, { code: 'access_denied' }]);
  assert.equal(calls.some(call => call.endpoint === 'latent_phase4_notifications'), false);
});

test('notification endpoint returns no record details when the receipt is unavailable', async t => {
  const { handle } = setup(t, { notifications: 'enabled', notificationResult: { status: 'not_found' } });
  const response = await handle(request('PATCH', notificationsPath, { id: notification.id }, appearance));
  assert.deepEqual([response.status, await response.json()], [404, { code: 'not_found' }]);
});

test('notification contract accepts redacted access changes and rejects attempts to project case details', () => {
  const redacted = { ...notification, kind: 'access_ended', alertId: null, title: null, actorName: null };
  assert.deepEqual(readNotificationFeed({ unread: 1, items: [redacted] }), { unread: 1, items: [redacted] });
  assert.equal(readNotificationFeed({ unread: 1, items: [{ ...redacted, alertId: 'ALT-001' }] }), undefined);
  assert.equal(readNotificationFeed({ unread: 1, items: [{ ...redacted, deadlineAt: noticeTime }] }), undefined);
  assert.equal(readNotificationFeed({ unread: 0, items: [redacted] }), undefined);
});

test('simulation notification endpoint uses a prefiltered recipient inbox and blocks unrelated receipts', async t => {
  const synthetic = { ...notification, alertId: 'LIFE-TEST-001', syntheticTest: true };
  const simulationContext = { [profileContextHeader]: 'phase4_development/TEST-001' };
  const { handle, calls } = setup(t, { source: 'integrated-simulation', notifications: 'enabled',
    notificationResult: { status: 'available', unread: 1, items: [synthetic] } });
  const response = await handle(request('GET', notificationsPath, undefined, simulationContext));
  assert.deepEqual(await response.json(), { unread: 1, items: [synthetic] });
  assert.equal(calls.at(-1).endpoint, 'latent_phase4_simulation_notifications');
});

test('simulation notification receipt cannot mark an unrelated record read', async t => {
  const simulationContext = { [profileContextHeader]: 'phase4_development/TEST-001' };
  const unrelated = setup(t, { source: 'integrated-simulation', notifications: 'enabled',
    notificationResult: { status: 'not_found' } });
  assert.equal((await unrelated.handle(request('PATCH', notificationsPath, { id: notification.id }, simulationContext))).status, 404);
  assert.equal(unrelated.calls.at(-1).endpoint, 'latent_phase4_simulation_notifications');
});

const recommendation = {
  staffId: 'STAFF-CANDIDATE', qualification: 'thermal', availability: 'available', relevantCompletions: 2, activeCases: 1,
};
const rankedLifecycle = {
  status: 'available', revision: 3, actions: ['assign'], inspections: [],
  candidates: [{ staffId: 'STAFF-CANDIDATE', name: 'Fixture Engineer' }, { staffId: 'OTHER', name: 'Other Eligible Engineer' }],
};
const recommendArgs = {
  lifecycle: 'enabled', recommendations: 'enabled', profile: { role: 'supervisor' }, lifecycleResult: rankedLifecycle,
};
const assignmentRoute = lifecyclePath + '?alert=ALT-001';

test('recommendations enrich the existing assignment view with verified session and revision', async t => {
  const { handle, calls } = setup(t, {
    ...recommendArgs,
    recommendationResult: { status: 'available', recommendations: [recommendation, { ...recommendation, staffId: 'CHANGED-ELIGIBILITY' }] },
  });
  const response = await handle(request('GET', assignmentRoute, undefined, appearance));
  assert.equal(response.status, 200);
  const { actions, candidates, recommendations } = await response.json();
  assert.deepEqual(recommendations, [recommendation]);
  assert.deepEqual(candidates, rankedLifecycle.candidates);
  assert.deepEqual(actions, ['assign']);
  assert.deepEqual(calls.at(-1).payload, {
    p_case_id: 'ALT-001', p_expected_staff: defaultProfile.staffId, p_revision: 3,
    p_dataset: dataset, p_token_hash: evaluatorHash,
  });
  assert.equal(calls.at(-1).endpoint, 'latent_phase4_engineer_recommendations');
});

test('recommendations fail independently of the manual assignment controls', async t => {
  const { handle } = setup(t, { ...recommendArgs, recommendationFailure: true });
  const response = await handle(request('GET', assignmentRoute, undefined, appearance));
  assert.equal(response.status, 200);
  const view = await response.json();
  assert.deepEqual(view.candidates, rankedLifecycle.candidates);
  assert.deepEqual(view.actions, ['assign']);
  assert.equal(view.recommendations, null);
});

for (const [context, changes, route, headers] of [
  ['engineer', { profile: { role: 'engineer' } }, assignmentRoute, appearance],
  ['reviewer', { profile: { role: 'reviewer' } }, assignmentRoute, appearance],
  ['synthetic lifecycle test', {}, lifecyclePath + '?alert=LIFE-TEST-001', appearance],
  ['lifecycle transfer', { lifecycleResult: { ...rankedLifecycle, actions: ['transfer_lead'] } }, assignmentRoute, appearance],
  ['flag disabled', { recommendations: undefined }, assignmentRoute, appearance],
  ['no client identity context', {}, assignmentRoute, {}],
]) {
  test(`recommendation read does not run for ${context}`, async t => {
    const { handle, calls } = setup(t, { ...recommendArgs, ...changes });
    const response = await handle(request('GET', route, undefined, headers));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).recommendations, undefined);
    assert.equal(calls.some(call => call.endpoint === 'latent_phase4_engineer_recommendations'), false);
  });
}

test('recommendations preserve missing availability and reject unsupported qualifications or duplicate candidates', () => {
  const unknown = { ...recommendation, availability: null, relevantCompletions: 0 };
  assert.deepEqual(readEngineerRecommendations([unknown]), [unknown]);
  assert.equal(readEngineerRecommendations([{ ...unknown, qualification: 'unclassified' }]), undefined);
  assert.equal(readEngineerRecommendations([{ ...unknown, activeCases: -1 }]), undefined);
  assert.equal(readEngineerRecommendations([unknown, unknown]), undefined);
});

test('integrated simulation keeps V1 records read-only and projects only enrolled lifecycle cases', async t => {
  const { handle, calls } = setup(t, { source: 'integrated-simulation', lifecycle: 'enabled' });
  const response = await handle(request('GET', '/api/workspace-data'));
  assert.equal(response.status, 200);
  const workspace = await response.json();
  assert.equal(workspace.simulation, true);
  assert.deepEqual(workspace.cases.map(item => [item.id, item.training]), [['ALT-001', true], ['LIFE-TEST-001', undefined]]);
  const read = calls.filter(call => call.endpoint === 'latent_phase4_workspace_read');
  assert.deepEqual(read.map(call => call.payload.p_training).sort(), [false, true]);
  assert.equal((await handle(request('GET', '/api/investigation-lifecycle?alert=ALT-001'))).status, 404);
  assert.equal((await handle(request('GET', '/api/operational-case?alert=ALT-001'))).status, 404);
  assert.equal((await handle(request('GET', '/api/investigation-lifecycle?alert=LIFE-TEST-001'))).status, 200);
});

test('simulation rejects a lifecycle fixture attached to a registered V1 engine before a lifecycle mutation', async t => {
  const { handle, calls } = setup(t, { source: 'integrated-simulation', lifecycle: 'enabled', simulationEngine: 'registered' });
  const workspace = await (await handle(request('GET', '/api/workspace-data'))).json();
  assert.deepEqual(workspace.cases.map(item => item.id), ['ALT-001']);
  assert.equal((await handle(request('GET', '/api/workspace-data?alert=LIFE-TEST-001'))).status, 404);
  assert.equal((await handle(request('GET', '/api/investigation-lifecycle?alert=LIFE-TEST-001'))).status, 404);
  assert.equal(calls.some(call => call.endpoint === 'latent_phase4_investigation_lifecycle'), false);
});

test('reviewed fictional overlay replaces the V1 source and preserves authenticated lifecycle access', async t => {
  const { handle } = setup(t, { source: 'integrated-simulation', lifecycle: 'enabled', simulationEngine: 'mapped' });
  const response = await handle(request('GET', '/api/workspace-data'));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.cases.map(item => item.id), ['LIFE-TEST-ALT-001']);
  assert.equal(data.cases[0].sourceAlertId, 'ALT-001');
  assert.equal(data.cases[0].observations.length, 3);
  assert.equal((await handle(request('GET', '/api/workspace-data?alert=LIFE-TEST-ALT-001'))).status, 200);
  assert.equal((await handle(request('GET', '/api/investigation-lifecycle?alert=LIFE-TEST-ALT-001'))).status, 200);
  assert.equal((await handle(request('GET', '/api/investigation-lifecycle?alert=ALT-001'))).status, 404);
});

test('automatic research saves require the matching account and strip free text', async t => {
  const { handle, calls } = setup(t);
  const entries = [{ timestamp: '2026-12-04T12:00:00Z', page: 'dashboard', category: 'Navigation',
    observed: 'untrusted typed value', offered: 'untrusted description', status: 'shown' }];
  const save = headers => handle(request('POST', '/api/ux-log', { entries, automatic: true }, headers));
  assert.equal((await save({})).status, 409);
  assert.equal((await save({ [profileContextHeader]: dataset + '/OTHER' })).status, 409);
  assert.equal((await save(appearance)).status, 200);
  const writes = calls.filter(call => call.endpoint === 'ux_event_batches');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].payload.entries, [{
    ...entries[0], observed: 'Navigation event', offered: 'Adaptation shown',
  }]);
});

test('UX monitoring returns only aggregates to an authenticated simulation supervisor', async t => {
  const profile = {...defaultProfile,datasetKey:'phase4_development',role:'supervisor'};
  const {handle,calls} = setup(t,{source:'integrated-simulation',profile});
  const headers = {[profileContextHeader]:profileContext(profile)};
  const response = await handle(request('GET','/api/ux-monitoring',undefined,headers));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{windowDays:30,accounts:2,events:5,repeatedErrors:1,hesitation:1,guidance:3,contrast:1,unclassifiedAccessibility:1});
  assert.equal(calls.filter(c=>c.endpoint==='latent_phase4_ux_monitoring').length,1);
  assert.equal((await handle(request('GET','/api/ux-monitoring'))).status,409);
  assert.equal((await handle(request('GET','/api/ux-monitoring',undefined,{...headers,cookie:''}))).status,401);
  assert.equal(calls.filter(c=>c.endpoint==='latent_phase4_ux_monitoring').length,1);
});
for (const role of ['engineer','reviewer']) test('UX monitoring rejects '+role+' before aggregate RPC', async t=>{
  const profile = {...defaultProfile,datasetKey:'phase4_development',role};
  const {handle,calls} = setup(t,{source:'integrated-simulation',profile});
  const response = await handle(request('GET','/api/ux-monitoring',undefined,{[profileContextHeader]:profileContext(profile)}));
  assert.equal(response.status,403);
  assert.equal(calls.some(c=>c.endpoint==='latent_phase4_ux_monitoring'),false);
});
test('UX monitoring preserves database denial rather than reporting zero events', async t=>{
  const profile = {...defaultProfile,datasetKey:'phase4_development',role:'supervisor'};
  const {handle}=setup(t,{source:'integrated-simulation',profile,monitoringResult:{status:'forbidden'}});
  assert.equal((await handle(request('GET','/api/ux-monitoring',undefined,{[profileContextHeader]:profileContext(profile)}))).status,403);
});
