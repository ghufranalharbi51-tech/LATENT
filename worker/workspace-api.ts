import { record } from '../shared/decision-contract.ts';
import { readWorkspaceSnapshot, recordIdPattern, trainingDatasetKey, type WorkspaceSnapshot } from '../shared/operational-contract.ts';
import { isLifecycleTestCase } from '../shared/investigation-lifecycle.ts';
import { mappedSimulationCase, sourceForOverlay } from '../shared/unified-simulation.ts';
import { json, problem, sameOrigin } from './request.ts';
import { authorizeSession, identityProblem, operationalRpc, type SessionEnv } from './session.ts';

export async function loadWorkspaceData(request: Request, env: SessionEnv, proof: string, caseId?: string): Promise<{ data: WorkspaceSnapshot; response?: never } | { data?: never; response: Response }> {
  if (env.operationalSimulation) {
    // Both reads independently authenticate the account. Operational rows are
    // admitted only from the existing enrollment-scoped lifecycle review cases.
    const source = { ...env, operationalSimulation: false };
    const mapping = caseId ? sourceForOverlay(caseId) : undefined;
    const [training, operational] = await Promise.all([
      loadWorkspaceData(request, { ...source, operationalTraining: true }, proof,
        mapping?.sourceAlertId ?? (caseId && !isLifecycleTestCase(caseId) ? caseId : undefined)),
      caseId && !isLifecycleTestCase(caseId) ? undefined : loadWorkspaceData(request, { ...source, operationalTraining: false }, proof, caseId),
    ]);
    if (training?.response) return training;
    if (operational?.response) return operational;
    const baseline = training?.data ?? operational?.data;
    if (!baseline) return { response: problem('not_found', 404) };
    const lifecycleCases = operational?.data?.cases.filter(item => isLifecycleTestCase(item.id)) ?? [];
    if (caseId && isLifecycleTestCase(caseId) && !lifecycleCases.length) return { response: problem('not_found', 404) };
    const engines = new Map(training?.data?.engines.map(engine => [engine.id, engine]));
    const caseEngineIds = new Set(lifecycleCases.map(item => item.engineId));
    const demoEngineIds = new Set<string>();
    for (const engine of operational?.data?.engines ?? []) {
      if (caseEngineIds.has(engine.id) && engine.identity === 'fictional' && !engines.has(engine.id)) {
        engines.set(engine.id, engine);
        demoEngineIds.add(engine.id);
      }
    }
    const sourceCases = new Map(training?.data?.cases.map(item => [item.id, item]));
    const mapped = lifecycleCases.flatMap(item => {
      const sourceCase = sourceCases.get(sourceForOverlay(item.id)?.sourceAlertId ?? '');
      const joined = sourceCase && mappedSimulationCase(item, sourceCase);
      return joined ? [joined] : [];
    });
    const replaced = new Set(mapped.map(item => item.sourceAlertId));
    const cases = [...(training?.data?.cases.filter(item => (!caseId || item.id === caseId || item.id === mapping?.sourceAlertId)
      && !replaced.has(item.id)).map(item => ({ ...item, training: true as const })) ?? []),
      ...mapped, ...lifecycleCases.filter(item => demoEngineIds.has(item.engineId))];
    if (caseId && (cases.length !== 1 || cases[0].id !== caseId)) return { response: problem('not_found', 404) };
    return { data: { ...baseline, provenance: operational?.data?.provenance ?? baseline.provenance,
      simulation: true, engines: [...engines.values()], cases } };
  }
  try {
    const result = await operationalRpc(request, env, proof, 'latent_phase4_workspace_read',
      { p_training: env.operationalTraining === true, p_case_id: caseId ?? null });
    const status = record(result)?.status;
    if (status === 'not_found') return { response: problem('not_found', 404) };
    if (status !== 'available') return { response: identityProblem(status) };
    const data = readWorkspaceSnapshot(result);
    const kind = env.operationalTraining ? 'synthetic_training' : 'operational';
    const datasetKey = env.operationalTraining ? trainingDatasetKey : env.operationalDataset;
    if (data?.provenance.kind !== kind || data.provenance.datasetKey !== datasetKey
      || (caseId && (data.cases.length !== 1 || data.cases[0].id !== caseId))) {
      return { response: problem('workspace_data_unavailable', 503) };
    }
    return { data };
  } catch {
    return { response: problem('workspace_data_unavailable', 503) };
  }
}

export async function handleWorkspaceApi(request: Request, env: SessionEnv) {
  if (!env.operationalDataset) return problem('not_found', 404);
  if (request.method !== 'GET') return json({ code: 'method_not_allowed' }, 405, { allow: 'GET' });
  if (!sameOrigin(request)) return problem('origin_forbidden', 403);
  const params = [...new URL(request.url).searchParams];
  const caseId = params[0]?.[1];
  if (params.length && (params.length !== 1 || params[0][0] !== 'alert' || !caseId || !recordIdPattern.test(caseId))) {
    return problem('invalid_request', 400);
  }
  const auth = await authorizeSession(request, env, 'read');
  if ('response' in auth) return auth.response;
  if (auth.session.info.mode !== 'operational') return problem('not_found', 404);
  if (auth.session.info.identity.status !== 'authorized') return identityProblem(auth.session.info.identity.status);
  const result = await loadWorkspaceData(request, env, auth.session.proof, caseId);
  return result.data ? json(result.data) : result.response;
}
