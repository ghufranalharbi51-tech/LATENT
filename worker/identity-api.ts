import { record } from '../shared/decision-contract.ts';
import { isLifecycleTestCase } from '../shared/investigation-lifecycle.ts';
import { parseWorkPhone } from '../shared/work-phone.ts';
import { isAvailability, operationalCasePath, profileContext, profileContextHeader, profilePath, readIdentity } from '../shared/identity-contract.ts';
import { BadRequest, isJson, json, problem, readJson, sameOrigin } from './request.ts';
import { authorizeSession, identityProblem, operationalRpc, type SessionEnv } from './session.ts';

export async function handleIdentityApi(request: Request, env: SessionEnv) {
  if (!env.operationalDataset) return problem('not_found', 404);
  const url = new URL(request.url);
  const ownProfile = url.pathname === profilePath;
  const methods = ownProfile ? ['GET', 'PATCH'] : ['GET'];
  if (!methods.includes(request.method)) return json({ code: 'method_not_allowed' }, 405, { allow: methods.join(', ') });
  if (!sameOrigin(request)) return problem('origin_forbidden', 403);

  const auth = await authorizeSession(request, env, 'read');
  if ('response' in auth) return auth.response;
  const { info, proof } = auth.session;
  if (info.mode !== 'operational') return problem('not_found', 404);
  if (info.identity.status !== 'authorized') return identityProblem(info.identity.status);

  try {
    if (ownProfile) {
      if (url.search) return problem('invalid_request', 400);
      if (request.method === 'GET') return json(info.identity);
      if (info.identity.profile.role === 'reviewer') return problem('access_denied', 403);
      if (request.headers.get(profileContextHeader) !== profileContext(info.identity.profile)) return problem('identity_changed', 409);
      if (!isJson(request)) return problem('json_required', 415);
      const changes = await readJson(request, 1024);
      if (!changes || !Object.keys(changes).length || Object.keys(changes).some(key => !['workPhone', 'availability'].includes(key))) {
        return problem('invalid_request', 400);
      }
      if (Object.prototype.hasOwnProperty.call(changes, 'workPhone') && changes.workPhone !== null) {
        const phone = typeof changes.workPhone === 'string' ? parseWorkPhone(changes.workPhone) : undefined;
        if (!phone) return problem('invalid_contact', 400);
        changes.workPhone = phone.number;
      }
      if (Object.prototype.hasOwnProperty.call(changes, 'availability') && !isAvailability(changes.availability)) return problem('invalid_request', 400);
      const result = await operationalRpc(request, env, proof, 'latent_phase4_update_profile',
        { p_expected_staff: info.identity.profile.staffId, p_changes: changes });
      const status = record(result)?.status;
      if (status === 'invalid') return problem('invalid_request', 400);
      if (status === 'identity_changed') return problem('identity_changed', 409);
      const identity = readIdentity(result);
      if (identity?.status === 'authorized' && identity.profile.staffId === info.identity.profile.staffId
        && identity.profile.datasetKey === info.identity.profile.datasetKey) return json(identity);
      if (status === 'authorized') return problem('identity_unavailable', 503);
      return identityProblem(status);
    }

    if (url.pathname !== operationalCasePath) return problem('not_found', 404);
    const alertId = url.searchParams.get('alert');
    if (Array.from(url.searchParams).length !== 1 || !alertId || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(alertId)) {
      return problem('invalid_request', 400);
    }
    if (env.operationalSimulation && !isLifecycleTestCase(alertId)) return problem('not_found', 404);
    const result = record(await operationalRpc(request, env, proof, 'latent_phase4_case_access', { p_case_id: alertId }));
    if (result?.status === 'not_found') return problem('not_found', 404);
    if (result?.status !== 'authorized') return identityProblem(result?.status);
    if (result.alertId !== alertId || ![null, 'lead', 'collaborator'].includes(result.caseRole as string | null)) {
      return problem('identity_unavailable', 503);
    }
    return json({ alertId, caseRole: result.caseRole });
  } catch (error) {
    if (error instanceof BadRequest) {
      return problem(error.message, error.message === 'payload_too_large' ? 413 : error.message === 'request_timeout' ? 408 : 400);
    }
    return problem('identity_unavailable', 503);
  }
}
