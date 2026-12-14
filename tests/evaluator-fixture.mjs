import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const evaluatorId = '846283d7-51fa-4731-9dce-d20371b3e267';
export const storageScope = 'd660c12c-e283-4aa7-9914-e49b863ac82a';
export const evaluatorToken = 'A'.repeat(43);
export const evaluatorCookie = '__Host-latent_session=' + evaluatorToken;
export const evaluatorHash = createHash('sha256').update(evaluatorToken).digest('hex');
export const sessionEnv = {
  SUPABASE_URL: 'https://fixture.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture_only',
  SUPABASE_AUTH_KEY: 'sb_publishable_fixture_only',
  LATENT_EVALUATOR_IDS: evaluatorId,
};
export const activeSession = () => ({ evaluatorId, storageScope, expiresAt: new Date(Date.now() + 7200_000).toISOString(), retryAfter: 0 });

export function withEvaluator(upstream = () => assert.fail('Unexpected upstream request')) {
  return async (url, options) => {
    if (String(url) !== sessionEnv.SUPABASE_URL + '/rest/v1/rpc/latent_use_session') return upstream(url, options);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.apikey, sessionEnv.SUPABASE_SECRET_KEY);
    const { p_token_hash: hash, p_operation: operation } = JSON.parse(options.body);
    assert.ok(['read', 'analysis', 'storage'].includes(operation));
    return Response.json(hash === evaluatorHash ? activeSession() : null);
  };
}

export function mockAfterSession(t, upstream) {
  const mock = t.mock.fn(upstream);
  t.mock.method(globalThis, 'fetch', withEvaluator(mock));
  return mock;
}
