import { record } from '../shared/decision-contract.ts';
import { emailPattern, maxEmailLength, maxPasswordLength, readSessionInfo, type SessionInfo } from '../shared/session-contract.ts';
import { sessionIdPattern } from '../shared/ux-log.ts';
import { BadRequest, json, problem, readJson, sameOrigin, isJson } from './request.ts';
import { isSupabaseSecret, projectOrigin, type SupabaseEnv } from './supabase.ts';
import { readIdentity } from '../shared/identity-contract.ts';

export type SessionEnv = SupabaseEnv & {
  SUPABASE_AUTH_KEY?: string;
  LATENT_EVALUATOR_IDS?: string;
  operationalDataset?: string;
  operationalTraining?: boolean;
  operationalSimulation?: boolean;
  operationalLifecycle?: boolean;
  operationalAssignmentAvailability?: boolean;
  operationalNotifications?: boolean;
  operationalEngineerRecommendations?: boolean;
};

type SessionOperation = 'read' | 'end' | 'analysis' | 'storage';
type VerifiedSession = { info: SessionInfo; storageScope: string; proof: string };
type Authorization = { session: VerifiedSession } | { response: Response };
type SessionStore = { origin: string; key: string; evaluators: Set<string> };

const cookieName = '__Host-latent_session';
const cookieFlags = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const sessionAge = 7200;

class SessionError extends Error {
  readonly category: string;
  readonly upstreamStatus?: number;

  constructor(category: string, upstreamStatus?: number) {
    super(category);
    this.category = category;
    this.upstreamStatus = upstreamStatus;
  }
}

function sessionStore(env: SessionEnv): SessionStore {
  const origin = projectOrigin(env.SUPABASE_URL);
  const key = env.SUPABASE_SECRET_KEY;
  const evaluators = env.LATENT_EVALUATOR_IDS?.split(',').map(value => value.trim().toLowerCase());
  if (!origin) throw new SessionError(env.SUPABASE_URL ? 'invalid_project_url' : 'missing_project_url');
  if (!isSupabaseSecret(key)) throw new SessionError(key ? 'invalid_secret_key_format' : 'missing_secret_key');
  if (!env.operationalDataset && (!evaluators?.length || !evaluators.every(id => sessionIdPattern.test(id)))) {
    throw new SessionError('invalid_evaluator_allowlist');
  }
  return { origin, key, evaluators: new Set(evaluators) };
}

function unavailable(operation: string, error: unknown) {
  console.warn('evaluator_session_failure', {
    operation,
    category: error instanceof SessionError ? error.category : 'session_backend_unavailable',
    ...(error instanceof SessionError && error.upstreamStatus !== undefined && { upstreamStatus: error.upstreamStatus }),
  });
  return problem('session_unavailable', 503);
}

function readToken(request: Request) {
  const values = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .filter(part => part.startsWith(cookieName + '='));
  if (values?.length !== 1) return;
  const value = values[0].slice(cookieName.length + 1);
  if (/^[A-Za-z0-9_-]{43}$/.test(value)) return value;
}

async function tokenHash(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function send(request: Request, url: string, key: string, body: unknown) {
  return fetch(url, {
    method: 'POST',
    headers: { apikey: key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(7000)]),
  });
}

async function rpc(request: Request, store: SessionStore, name: string, args: object) {
  const response = await send(request, store.origin + '/rest/v1/rpc/' + name, store.key, args);
  if (!response.ok) throw new SessionError('session_store_error', response.status);
  return response.json();
}

export async function operationalRpc(request: Request, env: SessionEnv, proof: string,
  name: 'latent_phase4_identity' | 'latent_phase4_update_profile' | 'latent_phase4_case_access' | 'latent_phase4_workspace_read' | 'latent_phase4_investigation_lifecycle' | 'latent_phase4_notifications' | 'latent_phase4_simulation_notifications' | 'latent_phase4_lifecycle_availability' | 'latent_phase4_engineer_recommendations' | 'latent_phase4_ux_monitoring', args: object = {}) {
  if (!env.operationalDataset) throw new SessionError('identity_scope_unavailable');
  return rpc(request, sessionStore(env), name, { ...args, p_token_hash: proof, p_dataset: env.operationalDataset });
}

async function publicSession(request: Request, env: SessionEnv, proof: string, expiresAt: string): Promise<SessionInfo | null> {
  if (!env.operationalDataset) return { expiresAt };
  try {
    const result = await operationalRpc(request, env, proof, 'latent_phase4_identity');
    if (record(result)?.status === 'expired') return null;
    return { expiresAt, mode: 'operational', identity: readIdentity(result) ?? { status: 'unavailable' } };
  } catch {
    return { expiresAt, mode: 'operational', identity: { status: 'unavailable' } };
  }
}

export async function authorizeSession(request: Request, env: SessionEnv, operation: Exclude<SessionOperation, 'end'>): Promise<Authorization> {
  const token = readToken(request);
  if (!token) return { response: problem('session_required', 401) };
  try {
    const store = sessionStore(env);
    const proof = await tokenHash(token);
    const result = await rpc(request, store, 'latent_use_session', { p_token_hash: proof, p_operation: operation });
    if (result === null) return { response: problem('session_required', 401) };
    const row = record(result);
    const session = readSessionInfo(row);
    const evaluatorId = row?.evaluatorId;
    const storageScope = row?.storageScope;
    const retryAfter = row?.retryAfter;
    if (!session || typeof evaluatorId !== 'string' || typeof storageScope !== 'string' || !sessionIdPattern.test(storageScope)
      || typeof retryAfter !== 'number' || !Number.isInteger(retryAfter) || retryAfter < 0 || retryAfter > 86400) {
      throw new SessionError('invalid_session_store_response');
    }
    if ((!env.operationalDataset && !store.evaluators.has(evaluatorId)) || Date.parse(session.expiresAt) <= Date.now()) {
      return { response: problem('session_required', 401) };
    }
    if (retryAfter) return { response: problem('rate_limited', 429, retryAfter) };
    const info = await publicSession(request, env, proof, session.expiresAt);
    if (!info) return { response: problem('session_required', 401) };
    if (operation !== 'read' && info.mode === 'operational' && info.identity.status !== 'authorized') {
      return { response: identityProblem(info.identity.status) };
    }
    return { session: { info, storageScope, proof } };
  } catch (error) {
    return { response: unavailable(operation, error) };
  }
}

async function signIn(request: Request, env: SessionEnv, allowAttempt: () => Promise<boolean>) {
  if (!isJson(request)) return problem('json_required', 415);
  try {
    const body = await readJson(request, 4096);
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const password = body?.password;
    if (!body || Object.keys(body).length !== 2 || !emailPattern.test(email) || email.length > maxEmailLength
      || typeof password !== 'string' || !password.length || password.length > maxPasswordLength) {
      return problem('invalid_request', 400);
    }
    if (!await allowAttempt()) return problem('rate_limited', 429, 60);
    const store = sessionStore(env);
    const publishableKey = env.SUPABASE_AUTH_KEY;
    if (!publishableKey || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
      throw new SessionError('invalid_auth_configuration');
    }
    const response = await send(request, store.origin + '/auth/v1/token?grant_type=password', publishableKey, { email, password });
    if (response.status === 429) return problem('rate_limited', 429, 60);
    if ([400, 401, 403, 422].includes(response.status)) return problem('invalid_credentials', 401);
    if (!response.ok) throw new SessionError('auth_provider_error', response.status);
    const account = record(await response.json());
    const id = record(account?.user)?.id;
    if (typeof id !== 'string' || !sessionIdPattern.test(id) || typeof account?.access_token !== 'string' || !account.access_token) {
      throw new SessionError('invalid_auth_response');
    }
    if (!env.operationalDataset && !store.evaluators.has(id.toLowerCase())) return problem('invalid_credentials', 401);
    const previous = env.operationalDataset && readToken(request);
    if (previous) await rpc(request, store, 'latent_use_session', {
      p_token_hash: await tokenHash(previous), p_operation: 'end',
    });
    const token = newToken();
    const proof = await tokenHash(token);
    const session = readSessionInfo({ expiresAt: await rpc(request, store, 'latent_start_session', {
      p_evaluator_id: id, p_token_hash: proof,
    }) });
    if (!session || Date.parse(session.expiresAt) <= Date.now()) throw new SessionError('invalid_session_store_response');
    const info = await publicSession(request, env, proof, session.expiresAt);
    if (!info) return problem('session_required', 401);
    return json(info, 200, { 'set-cookie': `${cookieName}=${token}; ${cookieFlags}; Max-Age=${sessionAge}` });
  } catch (error) {
    if (error instanceof BadRequest) {
      return problem(error.message, error.message === 'payload_too_large' ? 413 : error.message === 'request_timeout' ? 408 : 400);
    }
    return unavailable('sign_in', error);
  }
}

async function signOut(request: Request, env: SessionEnv) {
  const clearCookie = { 'set-cookie': `${cookieName}=; ${cookieFlags}; Max-Age=0` };
  try {
    const token = readToken(request);
    if (token) await rpc(request, sessionStore(env), 'latent_use_session', {
      p_token_hash: await tokenHash(token), p_operation: 'end',
    });
    return json({ signedOut: true }, 200, clearCookie);
  } catch (error) {
    unavailable('sign_out', error);
    return json({ code: 'session_unavailable' }, 503, clearCookie);
  }
}

export async function handleSession(request: Request, env: SessionEnv, allowAttempt: () => Promise<boolean>) {
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) {
    return json({ code: 'method_not_allowed' }, 405, { allow: 'GET, POST, DELETE' });
  }
  if (!sameOrigin(request)) return problem('origin_forbidden', 403);
  if (request.method === 'POST') return signIn(request, env, allowAttempt);
  if (request.method === 'DELETE') return signOut(request, env);
  const auth = await authorizeSession(request, env, 'read');
  return 'response' in auth ? auth.response : json(auth.session.info);
}

export function identityProblem(status: unknown) {
  if (status === 'expired') return problem('session_required', 401);
  if (status === 'unlinked' || status === 'unauthorized' || status === 'disabled' || status === 'forbidden') {
    return problem('access_denied', 403);
  }
  return problem('identity_unavailable', 503);
}

export function createSignInLimiter() {
  const attempts = new Map<string, { count: number; until: number }>();
  return async (key: string) => {
    const now = Date.now();
    const previous = attempts.get(key);
    if (previous && previous.until > now) {
      if (previous.count >= 8) return false;
      previous.count++;
      return true;
    }
    if (attempts.size >= 2048) {
      for (const [identity, entry] of attempts) {
        if (entry.until <= now) attempts.delete(identity);
      }
      if (attempts.size >= 2048) return false;
    }
    attempts.set(key, { count: 1, until: now + 60_000 });
    return true;
  };
}
