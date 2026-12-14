import { profileContext, profileContextHeader } from '../shared/identity-contract.ts';
import { maxStoredBatches, parseLogEntries, parseStoredBatches } from '../shared/ux-log.ts';
import { BadRequest, isJson, readJson, sameOrigin } from './request.ts';
import { authorizeSession, type SessionEnv } from './session.ts';
import { isSupabaseSecret, projectOrigin } from './supabase.ts';

const maxRequestBytes = 20_000;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function reply(code: string, status: number) {
  return Response.json({ code }, { status, headers });
}

function upstreamCategory(status: number) {
  if (status === 401 || status === 403) return 'upstream_access_denied';
  if (status === 404) return 'upstream_not_found';
  if (status === 429) return 'upstream_quota';
  if (status >= 500) return 'upstream_unavailable';
  return 'upstream_http_error';
}

export async function handleUxDatabase(
  request: Request,
  env: SessionEnv,
  checkRateLimit?: () => Promise<boolean>,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'POST') {
    return Response.json({ code: 'method_not_allowed' }, { status: 405, headers: { ...headers, allow: 'GET, POST' } });
  }
  if (!sameOrigin(request)) return reply('origin_forbidden', 403);
  if (request.method === 'POST' && !isJson(request)) return reply('json_required', 415);
  const authorization = await authorizeSession(request, env, 'storage');
  if ('response' in authorization) return authorization.response;
  const { storageScope } = authorization.session;
  const origin = projectOrigin(env.SUPABASE_URL);
  const secretKey = env.SUPABASE_SECRET_KEY;
  const operation = request.method === 'POST' ? 'save' : 'load';
  let stage = 'configuration';
  const failure = (category: string, code: string, status: number, upstreamStatus?: number) => {
    console.warn('study_database_failure', {
      component: 'supabase', operation, stage, category, ...(upstreamStatus !== undefined && { upstreamStatus }),
    });
    return reply(code, status);
  };
  if (!origin || !isSupabaseSecret(secretKey)) return failure('invalid_database_configuration', 'database_unavailable', 503);
  if (url.search) return reply('invalid_request', 400);
  const endpoint = new URL('/rest/v1/ux_event_batches', origin);

  let timeout: AbortSignal | undefined;
  try {
    stage = 'access_check';
    if (checkRateLimit && !await checkRateLimit()) return reply('rate_limited', 429);
    const options = {
      // Modern Supabase secret keys are sent as apikey. Do not forward them on redirects.
      headers: { apikey: secretKey, accept: 'application/json' },
      redirect: 'manual',
    } as const;
    stage = 'request_validation';
    if (operation === 'save') {
      const data = await readJson(request, maxRequestBytes);
      const entries = parseLogEntries(data?.entries);
      const automatic = data?.automatic === true;
      if (!data || Object.keys(data).length !== (automatic ? 2 : 1) || !entries) {
        return reply('invalid_request', 400);
      }
      if (automatic) {
        const { info } = authorization.session;
        if (info.mode !== 'operational' || info.identity.status !== 'authorized'
          || request.headers.get(profileContextHeader) !== profileContext(info.identity.profile)) return reply('identity_changed', 409);
        for (const entry of entries) {
          entry.observed = entry.category === 'Accessibility' && entry.observed === 'Automatic contrast after repeated form errors'
            ? 'Automatic contrast after repeated form errors' : entry.category + ' event';
          entry.offered = entry.status === 'shown' ? 'Adaptation shown' : 'Adaptation dismissed';
        }
      }
      stage = 'supabase_request';
      timeout = AbortSignal.timeout(8000);
      const upstream = await fetch(endpoint, {
        ...options,
        method: 'POST',
        headers: { ...options.headers, 'content-type': 'application/json', prefer: 'return=minimal' },
        body: JSON.stringify({ session_id: storageScope, entries }),
        signal: AbortSignal.any([request.signal, timeout]),
      });
      if (upstream.status !== 201) {
        const unconfirmed = upstream.ok || upstream.status >= 500 || upstream.status === 408;
        return failure(upstream.ok ? 'unexpected_save_status' : upstreamCategory(upstream.status),
          unconfirmed ? 'snapshot_unconfirmed' : 'database_error', 502, upstream.status);
      }
      return Response.json({ saved: true, count: entries.length }, { headers });
    }

    endpoint.searchParams.set('session_id', `eq.${storageScope}`);
    endpoint.searchParams.set('select', 'created_at,entries');
    endpoint.searchParams.set('order', 'created_at.desc,id.desc');
    endpoint.searchParams.set('limit', String(maxStoredBatches));
    stage = 'supabase_request';
    timeout = AbortSignal.timeout(8000);
    const upstream = await fetch(endpoint, { ...options, signal: AbortSignal.any([request.signal, timeout]) });
    if (!upstream.ok) return failure(upstreamCategory(upstream.status), 'database_error', 502, upstream.status);
    stage = 'response_validation';
    let raw: unknown;
    try { raw = await upstream.json(); }
    catch { return failure(timeout.aborted ? 'timeout' : 'response_json', 'database_error', 502, upstream.status); }
    const rows = parseStoredBatches(raw);
    if (!rows) return failure('stored_batches_shape', 'database_error', 502, upstream.status);
    return Response.json({ batches: rows }, { headers });
  } catch (error) {
    if (error instanceof BadRequest) {
      if (error.message === 'payload_too_large') return reply('payload_too_large', 413);
      if (error.message === 'request_timeout') return reply('request_timeout', 408);
      return reply('invalid_request', 400);
    }
    const code = stage === 'supabase_request' && operation === 'save' ? 'snapshot_unconfirmed' : 'database_unavailable';
    return failure(timeout?.aborted ? 'timeout' : request.signal.aborted ? 'request_aborted'
      : stage === 'supabase_request' ? 'connection_error' : 'internal_error', code, 503);
  }
}
