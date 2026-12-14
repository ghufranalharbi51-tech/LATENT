import { record } from '../shared/decision-contract.ts';
import { profileContext, profileContextHeader } from '../shared/identity-contract.ts';
import { readEngineerRecommendations } from '../shared/engineer-recommendations.ts';
import { isLifecycleTestCase, readLifecycleRequest, readLifecycleView } from '../shared/investigation-lifecycle.ts';
import { recordIdPattern } from '../shared/operational-contract.ts';
import { BadRequest, isJson, json, problem, readJson, sameOrigin } from './request.ts';
import { authorizeSession, identityProblem, operationalRpc, type SessionEnv } from './session.ts';
import { loadWorkspaceData } from './workspace-api.ts';

export async function handleLifecycleApi(request: Request, env: SessionEnv) {
  if (!env.operationalLifecycle || !env.operationalDataset || env.operationalTraining) return problem('not_found', 404);
  if (request.method !== 'GET' && request.method !== 'POST') return json({ code: 'method_not_allowed' }, 405, { allow: 'GET, POST' });
  if (!sameOrigin(request)) return problem('origin_forbidden', 403);

  const auth = await authorizeSession(request, env, 'read');
  if ('response' in auth) return auth.response;
  const { info, proof } = auth.session;
  if (info.mode !== 'operational') return problem('not_found', 404);
  if (info.identity.status !== 'authorized') return identityProblem(info.identity.status);
  const profile = info.identity.profile;
  const requestedContext = request.headers.get(profileContextHeader);
  const currentContext = profileContext(profile);
  if ((request.method === 'POST' || requestedContext !== null) && requestedContext !== currentContext) {
    return problem('identity_changed', 409);
  }

  const params = [...new URL(request.url).searchParams];
  const endpoint = 'latent_phase4_investigation_lifecycle';
  try {
    if (request.method === 'GET') {
      if (params.length !== 1 || params[0][0] !== 'alert' || !recordIdPattern.test(params[0][1])) return problem('invalid_request', 400);
      const caseId = params[0][1];
      if (env.operationalSimulation && !isLifecycleTestCase(caseId)) return problem('not_found', 404);
      if (env.operationalSimulation) {
        const visible = await loadWorkspaceData(request, env, proof, caseId);
        if (!visible.data?.cases.some(item => item.id === caseId && !item.training)) return visible.response ?? problem('not_found', 404);
      }
      const result = record(await operationalRpc(request, env, proof,
        env.operationalAssignmentAvailability ? 'latent_phase4_lifecycle_availability' : endpoint,
        { p_case_id: caseId, p_expected_staff: profile.staffId }));
      if (result?.status !== 'available') return lifecycleProblem(result?.status);
      const view = readLifecycleView(result);
      if (!view) return problem('lifecycle_unavailable', 503);
      const { actions, candidates, inspections, revision, simulationRecommendations } = view;
      const lifecycle = { actions, candidates, inspections, revision,
        ...(env.operationalSimulation && profile.role === 'supervisor' && simulationRecommendations !== undefined && { simulationRecommendations }) };
      if (!env.operationalEngineerRecommendations || profile.role !== 'supervisor' || !actions.includes('assign')
        || requestedContext !== currentContext || isLifecycleTestCase(caseId)) return json(lifecycle);
      if (candidates.length === 0) return json({ ...lifecycle, recommendations: [] });
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(2500)]);
        const ranked = record(await operationalRpc(new Request(request, { signal }), env, proof, 'latent_phase4_engineer_recommendations', {
          p_case_id: caseId, p_expected_staff: profile.staffId, p_revision: revision,
        }));
        const recommendations = ranked?.status === 'available' ? readEngineerRecommendations(ranked.recommendations) : undefined;
        return json({ ...lifecycle, recommendations: recommendations?.filter(option =>
          candidates.some(candidate => candidate.staffId === option.staffId)) ?? null });
      } catch {
        // Recommendations are advisory. The verified assignment controls remain usable.
        return json({ ...lifecycle, recommendations: null });
      }
    }
    if (params.length) return problem('invalid_request', 400);
    if (!isJson(request)) return problem('json_required', 415);
    const input = readLifecycleRequest(await readJson(request, 8192));
    if (!input) return problem('invalid_request', 400);
    if (env.operationalSimulation && !isLifecycleTestCase(input.alertId)) return problem('not_found', 404);
    if (env.operationalSimulation) {
      const visible = await loadWorkspaceData(request, env, proof, input.alertId);
      if (!visible.data?.cases.some(item => item.id === input.alertId && !item.training)) return visible.response ?? problem('not_found', 404);
    }
    const result = record(await operationalRpc(request, env, proof, endpoint, {
      p_case_id: input.alertId, p_expected_staff: profile.staffId, p_revision: input.revision,
      p_operation_id: input.operationId, p_command: input.command,
    }));
    if (result?.status !== 'saved') return lifecycleProblem(result?.status);
    return result.revision === input.revision + 1
      ? json({ revision: result.revision }) : problem('lifecycle_unavailable', 503);
  } catch (error) {
    if (error instanceof BadRequest) {
      return problem(error.message, error.message === 'payload_too_large' ? 413 : error.message === 'request_timeout' ? 408 : 400);
    }
    return problem('lifecycle_unavailable', 503);
  }
}

function lifecycleProblem(status: unknown) {
  if (status === 'not_found') return problem(status, 404);
  if (status === 'conflict' || status === 'identity_changed') return problem(status, 409);
  if (status === 'forbidden' || status === 'ineligible') return problem(status, 403);
  if (status === 'invalid' || status === 'invalid_inspection') return problem(status, 400);
  if (status === 'expired' || status === 'disabled' || status === 'unlinked' || status === 'unauthorized') return identityProblem(status);
  return problem('lifecycle_unavailable', 503);
}
