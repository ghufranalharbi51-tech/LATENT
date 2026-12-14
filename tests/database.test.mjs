import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorker } from '../worker/index.ts';

import { evaluatorCookie, sessionEnv, storageScope, mockAfterSession, withEvaluator } from './evaluator-fixture.mjs';

const originalFetch = globalThis.fetch;
test.beforeEach(() => { globalThis.fetch = withEvaluator(); });
test.afterEach(() => { globalThis.fetch = originalFetch; });

const origin = 'https://latent.example';
const path = origin + '/api/ux-log';
const entry = {
  timestamp: '2026-11-22T10:00:00.000Z',
  page: 'dashboard', category: 'Navigation',
  observed: 'Four alternating navigation steps.', offered: 'Find the right view.', status: 'shown',
};
const limiter = { limit: async () => ({ success: true }) };
const env = { ...sessionEnv, ANALYSIS_PER_CLIENT: limiter };
const { fetch: handleUxDatabase } = createWorker(() => { assert.fail('database requests must not invoke Gemini'); });
function req(method, body, overrides = {}) {
  return new Request(path,
    { method, headers: { origin, 'content-type': 'application/json', cookie: evaluatorCookie, ...overrides },
      body: method === 'POST' ? JSON.stringify(body) : undefined });
}
test('database endpoint refuses missing bindings, invalid access and cross origin', async () => {
  const payload = { entries: [entry] };
  for (const [input, config, status, error] of [
    [req('POST', payload), { SUPABASE_SECRET_KEY: undefined }, 503, 'session_unavailable'],
    [req('GET', null), { SUPABASE_SECRET_KEY: 'sb_publishable_wrong_role' }, 503, 'session_unavailable'],
    [req('GET', null), { SUPABASE_URL: 'https://demo.supabase.co.attacker.invalid' }, 503, 'session_unavailable'],
    [req('GET', null), { LATENT_EVALUATOR_IDS: undefined }, 503, 'session_unavailable'],
    [req('GET', null, { cookie: '__Host-latent_session=' + 'Z'.repeat(43) }), {}, 401, 'session_required'],
    [req('GET', null, { origin: 'https://other.invalid' }), {}, 403, 'origin_forbidden'],
    [req('POST', payload), { ANALYSIS_PER_CLIENT: { limit: async () => ({ success: false }) } }, 429, 'rate_limited'],
  ]) {
    const response = await handleUxDatabase(input, { ...env, ...config });
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, error);
  }
});
test('Worker saves and loads using the Supabase secret key and the validated session', async t => {
  const hesitation = { ...entry, page: 'decision-assistant', category: 'Hesitation',
    observed: 'Possible hesitation. The empty maintenance proposal field stayed focused for 20 seconds without input.',
    offered: 'Need a starting point?' };
  const entries = [entry, hesitation];
  const calls = [];
  mockAfterSession(t, async (url, options) => {
    calls.push({ url: new URL(url), options });
    return calls.length === 1 ? new Response(null, { status: 201 })
      : Response.json([{ created_at: '2026-11-22T10:00:00Z', entries }]);
  });
  const limitedKeys = [];
  const bindings = { ...env, ANALYSIS_PER_CLIENT: {
    limit: async ({ key }) => { limitedKeys.push(key); return { success: true }; },
  } };

  const saved = await handleUxDatabase(req('POST', { entries: [{ ...entry, id: 30, formValue: 'discard' }, hesitation] }), bindings);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { saved: true, count: entries.length });
  const browserGet = new Request(path, {
    headers: { 'sec-fetch-site': 'same-origin', cookie: evaluatorCookie },
  });
  const loaded = await handleUxDatabase(browserGet, bindings);
  assert.equal(loaded.status, 200);
  assert.deepEqual((await loaded.json()).batches[0].entries, entries);
  assert.equal(loaded.headers.get('cache-control'), 'no-store');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.prefer, 'return=minimal');
  assert.deepEqual(JSON.parse(calls[0].options.body), { session_id: storageScope, entries });
  assert.equal(calls[1].url.searchParams.get('session_id'), `eq.${storageScope}`);
  assert.equal(calls[1].url.searchParams.get('limit'), '5');
  for (const { url, options } of calls) {
    assert.equal(url.origin, env.SUPABASE_URL);
    assert.equal(url.pathname, '/rest/v1/ux_event_batches');
    assert.equal(options.headers.apikey, env.SUPABASE_SECRET_KEY);
    assert.equal(options.headers.authorization, undefined);
    assert.equal(options.headers['x-latent-database-code'], undefined);
    assert.equal(options.redirect, 'manual');
  }
  assert.deepEqual(limitedKeys, ['ux-log:local', 'ux-log:local']);
});
test('rejects malformed sessions, unknown categories and content types', async () => {
  const cases = [
    [req('POST', { sessionId: 'not-a-uuid', entries: [entry] }), 400],
    [req('POST', { entries: [{ ...entry, category: 'Password' }] }), 400],
    [req('POST', { entries: [] }), 400],
    [req('POST', { entries: [entry] }, { 'content-type': 'text/plain' }), 415],
  ];
  for (const [request, expected] of cases) {
    const result = await handleUxDatabase(request, env);
    assert.equal(result.status, expected);
  }
});

test('database rejects cross-origin GET and POST without same-origin authorization', async t => {
  mockAfterSession(t, () => { assert.fail('must not reach Supabase'); });
  const url = path;
  for (const headers of [
    { cookie: evaluatorCookie },
    { cookie: evaluatorCookie, 'sec-fetch-site': 'same-site' },
    { cookie: evaluatorCookie, 'sec-fetch-site': 'same-origin', origin: 'https://other.invalid' },
  ]) {
    assert.equal((await handleUxDatabase(new Request(url, { headers }), env)).status, 403);
  }
  const request = new Request(path, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', cookie: evaluatorCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ entries: [entry] }),
  });
  assert.equal((await handleUxDatabase(request, env)).status, 403);
});

test('enforces streamed byte limits and safely handles upstream failures and malformed reads', async t => {
  const fetchMock = mockAfterSession(t, () => { assert.fail('must reject before Supabase'); });
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(20_001)); controller.close(); } });
  const post = new Request(path, {
    method: 'POST', body: stream, duplex: 'half',
    headers: { origin, cookie: evaluatorCookie, 'content-type': 'application/json' },
  });
  assert.equal((await handleUxDatabase(post, env)).status, 413);
  const brokenLimiter = { limit: async () => { throw new Error('private runtime detail'); } };
  const failed = await handleUxDatabase(req('GET'), { ...env, ANALYSIS_PER_CLIENT: brokenLimiter });
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { code: 'database_unavailable' });
  for (const reply of [
    new Response(null, { status: 302, headers: { location: 'https://other.invalid/' } }),
    Response.json([{ created_at: 'not a date', entries: [entry] }]),
    Response.json([{ created_at: entry.timestamp, entries: [{ ...entry, page: 'invalid' }] }]),
  ]) {
    fetchMock.mock.mockImplementationOnce(async () => reply);
    const response = await handleUxDatabase(req('GET'), env);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { code: 'database_error' });
  }
});

test('reports configuration, permission, connection, timeout and acknowledgement failures without sensitive logs', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', ms => originalTimeout(ms === 8000 ? 25 : ms));
  const upstream = mockAfterSession(t, async () => Response.json([]));
  const log = () => warning.mock.calls.at(-1).arguments[1];
  const raw = { entries: [entry] };

  const configuration = await handleUxDatabase(req('GET'), { ...env, SUPABASE_URL: undefined });
  assert.deepEqual(await configuration.json(), { code: 'session_unavailable' });
  assert.equal(log().category, 'missing_project_url');
  assert.equal(log().operation, 'storage');
  assert.equal(upstream.mock.callCount(), 0);
  assert.deepEqual(await (await handleUxDatabase(req('GET'), env)).json(), { batches: [] });

  const marker = `private ${env.SUPABASE_SECRET_KEY} ${evaluatorCookie} ${storageScope} ${entry.observed} ${env.SUPABASE_URL}`;
  for (const [result, expected] of [
    [401, 'upstream_access_denied'], [404, 'upstream_not_found'], [503, 'upstream_unavailable'],
  ]) {
    upstream.mock.mockImplementationOnce(async () => new Response(marker, { status: result }));
    assert.deepEqual(await (await handleUxDatabase(req('GET'), env)).json(), { code: 'database_error' });
    assert.deepEqual(log(), { component: 'supabase', operation: 'load', stage: 'supabase_request', category: expected, upstreamStatus: result });
  }
  upstream.mock.mockImplementationOnce(async () => { throw new Error(marker); });
  assert.deepEqual(await (await handleUxDatabase(req('POST', raw), env)).json(), { code: 'snapshot_unconfirmed' });
  assert.equal(log().category, 'connection_error');
  upstream.mock.mockImplementationOnce(async (_url, options) => new Promise((_resolve, reject) => {
    const keepAlive = setTimeout(() => reject(new Error(marker)), 300);
    options.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(new Error(marker)); }, { once: true });
  }));
  assert.deepEqual(await (await handleUxDatabase(req('POST', raw), env)).json(), { code: 'snapshot_unconfirmed' });
  assert.equal(log().category, 'timeout');
  upstream.mock.mockImplementationOnce(async () => new Response('unexpected response', { status: 200 }));
  assert.deepEqual(await (await handleUxDatabase(req('POST', raw), env)).json(), { code: 'snapshot_unconfirmed' });
  assert.equal(log().category, 'unexpected_save_status');
  const logs = JSON.stringify(warning.mock.calls.map(call => call.arguments));
  for (const sensitive of [env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, evaluatorCookie, storageScope, entry.observed]) {
    assert.ok(!logs.includes(sensitive));
  }
});
