import { record } from '../shared/decision-contract';
import { readSessionInfo, sessionPath } from '../shared/session-contract';
import { profileContextHeader, profilePath, readIdentity, type ProfileUpdate } from '../shared/identity-contract';

export const sessionRequiredEvent = 'latent-session-required';

export function checkSessionResponse(response: Response, code: unknown) {
  if (response.status === 401 && code === 'session_required') window.dispatchEvent(new Event(sessionRequiredEvent));
}

export class SessionRequestError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function send(method: 'GET' | 'POST' | 'DELETE', signal?: AbortSignal, credentials?: { email: string; password: string }) {
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(18_000);
    response = await fetch(sessionPath, {
      method, mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(credentials && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(credentials) }),
    });
  } catch {
    throw new SessionRequestError('connection_error');
  }
  const data = record(await response.json().catch(() => undefined));
  return { response, data };
}

export async function getSession(signal?: AbortSignal) {
  const { response, data } = await send('GET', signal);
  if (response.status === 401 && data?.code === 'session_required') return null;
  const info = readSessionInfo(data);
  if (!response.ok || !info) throw new SessionRequestError('session_unavailable');
  return info;
}

export async function signIn(email: string, password: string, signal: AbortSignal) {
  const { response, data } = await send('POST', signal, { email, password });
  const info = readSessionInfo(data);
  if (!response.ok || !info) {
    throw new SessionRequestError(typeof data?.code === 'string' ? data.code : 'session_unavailable');
  }
  return info;
}

export async function signOut() {
  const { response, data } = await send('DELETE');
  if (response.ok && data?.signedOut === true) return true;
  // The API expires the browser cookie even if the server could not confirm revocation.
  if (response.status === 503 && data?.code === 'session_unavailable') return false;
  throw new SessionRequestError('session_unavailable');
}

export async function saveOperationalProfile(changes: ProfileUpdate, context: string, signal: AbortSignal) {
  const response = await fetch(profilePath, {
    method: 'PATCH', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
    headers: { 'content-type': 'application/json', [profileContextHeader]: context }, body: JSON.stringify(changes),
  });
  const data = record(await response.json().catch(() => undefined));
  checkSessionResponse(response, data?.code);
  const identity = readIdentity(data);
  if (response.ok && identity?.status === 'authorized') return identity;
  throw new SessionRequestError(typeof data?.code === 'string' ? data.code : 'identity_unavailable');
}
