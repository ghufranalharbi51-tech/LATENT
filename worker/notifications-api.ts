import { record } from '../shared/decision-contract.ts';
import { profileContext, profileContextHeader } from '../shared/identity-contract.ts';
import { isNotificationTime, notificationIdPattern, readNotificationFeed } from '../shared/notifications.ts';
import { BadRequest, isJson, json, problem, readJson, sameOrigin } from './request.ts';
import { authorizeSession, identityProblem, operationalRpc, type SessionEnv } from './session.ts';

export async function handleNotificationsApi(request: Request, env: SessionEnv) {
  if (!env.operationalNotifications || !env.operationalDataset || env.operationalTraining) return problem('not_found', 404);
  if (request.method !== 'GET' && request.method !== 'PATCH') return json({ code: 'method_not_allowed' }, 405, { allow: 'GET, PATCH' });
  if (!sameOrigin(request)) return problem('origin_forbidden', 403);
  if (new URL(request.url).search) return problem('invalid_request', 400);
  const auth = await authorizeSession(request, env, 'read');
  if ('response' in auth) return auth.response;
  const { info, proof } = auth.session;
  if (info.mode !== 'operational') return problem('not_found', 404);
  if (info.identity.status !== 'authorized') return identityProblem(info.identity.status);
  const profile = info.identity.profile;
  if (request.headers.get(profileContextHeader) !== profileContext(profile)) return problem('identity_changed', 409);

  try {
    let id: string | null = null;
    if (request.method === 'PATCH') {
      if (!isJson(request)) return problem('json_required', 415);
      const body = await readJson(request, 512);
      if (!body || Object.keys(body).length !== 1 || typeof body.id !== 'string' || !notificationIdPattern.test(body.id)) {
        return problem('invalid_request', 400);
      }
      id = body.id;
    }
    const endpoint = env.operationalSimulation ? 'latent_phase4_simulation_notifications' : 'latent_phase4_notifications';
    const read = async (mark: string | null) => record(await operationalRpc(request, env, proof, endpoint, {
      p_expected_staff: profile.staffId, p_mark_read: mark,
    }));
    const result = await read(id);
    const status = result?.status;
    if (id === null && status === 'available') {
      const feed = readNotificationFeed(result);
      if (feed && env.operationalSimulation && !feed.items.every(item => item.syntheticTest)) return problem('notifications_unavailable', 503);
      if (feed) return json(feed);
    }
    if (id !== null && status === 'saved' && isNotificationTime(result?.readAt)) return json({ readAt: result.readAt });
    if (status === 'identity_changed') return problem(status, 409);
    if (status === 'not_found') return problem(status, 404);
    if (status === 'invalid') return problem('invalid_request', 400);
    if (status === 'expired' || status === 'unlinked' || status === 'unauthorized' || status === 'disabled') return identityProblem(status);
    return problem('notifications_unavailable', 503);
  } catch (error) {
    if (error instanceof BadRequest) {
      return problem(error.message, error.message === 'payload_too_large' ? 413 : error.message === 'request_timeout' ? 408 : 400);
    }
    return problem('notifications_unavailable', 503);
  }
}
