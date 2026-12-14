import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createVercelApi } from '../server/vercel-api.ts';
import { activeSession, evaluatorCookie, evaluatorId, sessionEnv } from './evaluator-fixture.mjs';

const origin = 'https://session-fixture.example';
const otherId = '2a9ed218-1c44-4512-b89e-7585e46dd646';
const credentials = { email: 'evaluator@example.test', password: 'synthetic-fixture-password' };

function request(method, path = '/api/session', body, headers = {}) {
  return new Request(origin + path, {
    method,
    headers: { origin, ...(body && { 'content-type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  });
}

function mockSupabase(t, upstream) {
  return t.mock.method(globalThis, 'fetch', async (resource, options) => {
    const url = new URL(resource);
    assert.equal(url.origin, sessionEnv.SUPABASE_URL);
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    const key = url.pathname === '/auth/v1/token' ? sessionEnv.SUPABASE_AUTH_KEY : sessionEnv.SUPABASE_SECRET_KEY;
    assert.equal(options.headers.apikey, key);
    assert.equal(options.headers.cookie, undefined);
    return upstream(url, JSON.parse(options.body));
  });
}

test('verifies a provisioned evaluator, issues a server-only cookie, and revokes it on sign out', async t => {
  let digest;
  const providerToken = 'synthetic-provider-session-from-fixture';
  const calls = mockSupabase(t, (url, body) => {
    if (url.pathname === '/auth/v1/token') {
      assert.equal(url.searchParams.get('grant_type'), 'password');
      assert.deepEqual(body, credentials);
      return Response.json({ access_token: providerToken, user: { id: evaluatorId } });
    }
    if (url.pathname.endsWith('/latent_start_session')) {
      assert.equal(body.p_evaluator_id, evaluatorId);
      assert.match(body.p_token_hash, /^[0-9a-f]{64}$/);
      digest = body.p_token_hash;
      return Response.json(activeSession().expiresAt);
    }
    assert.equal(url.pathname, '/rest/v1/rpc/latent_use_session');
    if (digest !== body.p_token_hash) return Response.json(null);
    if (body.p_operation === 'end') { digest = undefined; return Response.json(null); }
    assert.equal(body.p_operation, 'read');
    return Response.json(activeSession());
  });
  const handle = createVercelApi(sessionEnv);
  const login = await handle(request('POST', '/api/session', credentials));
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^__Host-latent_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=7200$/);
  const pair = cookie.split(';')[0];
  const token = pair.split('=')[1];
  assert.equal(digest, createHash('sha256').update(token).digest('hex'));
  const publicSession = await login.json();
  assert.deepEqual(Object.keys(publicSession), ['expiresAt']);
  assert.ok(Date.parse(publicSession.expiresAt) > Date.now());
  assert.equal(login.headers.get('cache-control'), 'no-store');
  const current = await handle(request('GET', '/api/session', undefined, { cookie: pair }));
  assert.equal(current.status, 200);
  assert.deepEqual(Object.keys(await current.json()), ['expiresAt']);
  const logout = await handle(request('DELETE', '/api/session', undefined, { cookie: pair }));
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /^__Host-latent_session=; .*Max-Age=0$/);
  assert.equal((await handle(request('GET', '/api/session', undefined, { cookie: pair }))).status, 401);
  assert.equal(calls.mock.callCount(), 5);
});

test('rejects invalid and unprovisioned credentials without creating a session', async t => {
  let unlisted = false;
  const fetch = mockSupabase(t, url => {
    assert.equal(url.pathname, '/auth/v1/token');
    return unlisted ? Response.json({ access_token: 'synthetic-auth-result', user: { id: otherId } })
      : Response.json({ error: 'invalid_grant' }, { status: 400 });
  });
  const handle = createVercelApi(sessionEnv);
  for (const mode of [false, true]) {
    unlisted = mode;
    const login = await handle(request('POST', '/api/session', credentials));
    assert.equal(login.status, 401);
    assert.equal(login.headers.get('set-cookie'), null);
    assert.deepEqual(await login.json(), { code: 'invalid_credentials' });
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('blocks unauthenticated analysis and storage and rejects malformed or expired sessions', async t => {
  let invalid = true;
  const fetch = mockSupabase(t, (url) => {
    assert.equal(url.pathname, '/rest/v1/rpc/latent_use_session');
    return Response.json(invalid ? null : { ...activeSession(), expiresAt: '2020-01-01T00:00:00Z' });
  });
  const handle = createVercelApi(sessionEnv);
  const missing = [
    request('POST', '/api/maintenance-analysis', { engineId: 'ENG-001', proposal: 'Inspect the example sensor' }),
    request('GET', '/api/ux-log'),
    request('POST', '/api/ux-log', { entries: [] }),
    request('GET', '/api/session', undefined, { cookie: '__Host-latent_session=invalid' }),
  ];
  for (const req of missing) {
    const denied = await handle(req);
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { code: 'session_required' });
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await handle(request('GET', '/api/session', undefined, { cookie: evaluatorCookie }))).status, 401);
  invalid = false;
  assert.equal((await handle(request('GET', '/api/ux-log', undefined, { cookie: evaluatorCookie }))).status, 401);
  assert.equal(fetch.mock.callCount(), 2);
});

test('enforces origin, bounded bodies and the login attempt budget before verifying credentials', async t => {
  const fetch = mockSupabase(t, () => Response.json({}, { status: 400 }));
  const handle = createVercelApi(sessionEnv);
  assert.equal((await handle(request('POST', '/api/session', credentials, { origin: 'https://different.invalid' }))).status, 403);
  assert.equal((await handle(request('DELETE', '/api/session', undefined, { origin: 'https://different.invalid' }))).status, 403);
  assert.equal((await handle(request('POST', '/api/session', { ...credentials, password: 'x'.repeat(5000) }))).status, 413);
  assert.equal(fetch.mock.callCount(), 0);
  for (let index = 0; index < 8; index++) assert.equal((await handle(request('POST', '/api/session', credentials))).status, 401);
  const limited = await handle(request('POST', '/api/session', credentials));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(fetch.mock.callCount(), 8);
});

test('enforces storage and AI session quotas before either endpoint contacts its provider', async t => {
  const fetch = mockSupabase(t, (url, args) => {
    assert.equal(url.pathname, '/rest/v1/rpc/latent_use_session');
    assert.ok(['analysis', 'storage'].includes(args.p_operation));
    return Response.json({ ...activeSession(), retryAfter: 23 });
  });
  const handle = createVercelApi({ ...sessionEnv, ANALYSIS_ENABLED: 'true' });
  for (const req of [
    request('POST', '/api/maintenance-analysis', { engineId: 'ENG-001', proposal: 'Compare sensor records' }, { cookie: evaluatorCookie }),
    request('GET', '/api/ux-log', undefined, { cookie: evaluatorCookie }),
  ]) {
    const response = await handle(req);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '23');
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('keeps session backend failures generic and clears the browser cookie if server revocation cannot be confirmed', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  mockSupabase(t, () => { throw new Error(sessionEnv.SUPABASE_SECRET_KEY + evaluatorCookie); });
  const handle = createVercelApi(sessionEnv);
  const read = await handle(request('GET', '/api/session', undefined, { cookie: evaluatorCookie }));
  assert.equal(read.status, 503);
  assert.deepEqual(await read.json(), { code: 'session_unavailable' });
  const logout = await handle(request('DELETE', '/api/session', undefined, { cookie: evaluatorCookie }));
  assert.equal(logout.status, 503);
  assert.match(logout.headers.get('set-cookie'), /^__Host-latent_session=; .*Max-Age=0$/);
  assert.deepEqual(warnings.mock.calls.map(call => call.arguments[1]), [
    { operation: 'read', category: 'session_backend_unavailable' },
    { operation: 'sign_out', category: 'session_backend_unavailable' },
  ]);
});
