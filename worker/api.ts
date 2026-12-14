import {
  decisionPath, parseAnalysis,
  type Evidence,
} from '../shared/decision-contract.ts';
import { prepareCaseReview } from './case-review.ts';
import { parseProposalClassification, validateProposal } from '../shared/proposal-validation.ts';
import { uxMonitoringPath } from '../shared/ux-monitoring.ts';
import { handleUxMonitoring } from './ux-monitoring-api.ts';
import { uxLogPath } from '../shared/ux-log.ts';
import { recordIdPattern, workspaceDataPath } from '../shared/operational-contract.ts';
import { handleWorkspaceApi, loadWorkspaceData } from './workspace-api.ts';
import { workspaceDecisionContext } from './workspace-decision.ts';
import { notificationsPath } from '../shared/notifications.ts';
import { handleNotificationsApi } from './notifications-api.ts';
import { lifecyclePath } from '../shared/investigation-lifecycle.ts';
import { handleLifecycleApi } from './lifecycle-api.ts';
import { sessionPath } from '../shared/session-contract.ts';
import { operationalCasePath, profilePath } from '../shared/identity-contract.ts';
import { engineBenchmarkEvidence, isSimulationEngine, type SimulationEngineId } from '../shared/engine-simulation.ts';
import { cmapssChannels } from '../src/data/cmapss.ts';
import { egtUpperLimit, illustrativeLatestEgt, illustrativeVibration } from '../src/sensorEvidence.ts';
import { geminiProvider, supportsReview, ProviderError, ProviderRequestError, type AnalysisInput, type DecisionProvider } from './provider.ts';
import { handleUxDatabase } from './database.ts';
import { BadRequest, isJson, json, problem, readJson, sameOrigin } from './request.ts';
import { authorizeSession, createSignInLimiter, handleSession, type SessionEnv } from './session.ts';
import { handleIdentityApi } from './identity-api.ts';
import { phase4Project, type Phase4Environment } from './phase4-project.ts';

export type ApiEnv = SessionEnv & Phase4Environment & {
  ASSETS: { fetch(request: Request): Promise<Response> };
  ANALYSIS_ENABLED?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
};
export type ProviderFactory = (key: string, model: string) => DecisionProvider;
type RateLimits = {
  signIn: () => Promise<boolean>;
  analysisClient: () => Promise<boolean>;
  analysisLocation: () => Promise<boolean>;
  databaseClient: () => Promise<boolean>;
};

const engineContexts = {
  'ENG-001': { description: 'Illustrative high-priority exhaust temperature alert with elevated example vibration.', evidence: [
    { id: 'example_egt', source: 'illustrative', label: 'Example EGT', value: `${illustrativeLatestEgt.value} °C` },
    { id: 'example_egt_limit', source: 'illustrative', label: 'Example EGT threshold', value: `${egtUpperLimit} °C` },
    { id: 'example_vibration', source: 'illustrative', label: 'Example vibration', value: `${illustrativeVibration.value} mm/s` },
    { id: 'example_vibration_limit', source: 'illustrative', label: 'Example vibration threshold', value: `${illustrativeVibration.upperLimit} mm/s` },
  ] },
  'ENG-002': { description: 'Illustrative elevated vibration alert. No numerical readings available.', evidence: [
    { id: 'example_vibration_alert', source: 'illustrative', label: 'Example alert', value: 'Elevated vibration' },
  ] },
  'ENG-003': { description: 'Illustrative engine without an active alert. No numerical readings available.', evidence: [] },
} satisfies Record<SimulationEngineId, { description: string; evidence: Evidence[] }>;

function makeContext(engineId: SimulationEngineId): AnalysisInput['context'] {
  const engine = engineContexts[engineId];
  const sample = engineBenchmarkEvidence(engineId);
  if (!sample) return { kind: 'illustrative-engine', ...engine };
  const readings = Object.entries(sample.readings).map(([id, value]): Evidence => {
    const channel = cmapssChannels[Number(id.slice(2)) - 1];
    return { id, source: 'simulator-reading', label: channel?.name ?? id,
      value: channel?.unit ? `${value} ${channel.unit}` : String(value) };
  });
  return {
    kind: 'fd001-simulator',
    description: `${engine.description} The fictional engine is assigned FD001 test unit ${sample.input.unitId}, terminal cycle ${sample.input.cycle}. The simulator readings and stored RUL are benchmark evidence. They do not establish the training alert or measure a physical aircraft.`,
    evidence: [...engine.evidence, ...readings,
      { id: 'benchmark_rul', source: 'model-prediction', label: 'FD001 GAT + GRU RUL', value: `${sample.rul.toFixed(2)} cycles` }],
  };
}

export function createApi(
  provider: ProviderFactory = geminiProvider,
  timeout = 30_000,
  providerName: 'gemini' | 'groq' = 'gemini',
) {
  const signInLimit = createSignInLimiter();
  const providerStage = `${providerName}_request`;
  const validationStage = 'proposal_validation';
  const inFlight = new Set<string>();
  return {
    async fetch(request: Request, env: ApiEnv, rateLimits?: Partial<RateLimits>): Promise<Response> {
      const url = new URL(request.url);
      if (env.LATENT_PHASE4_MODE && url.pathname.startsWith('/api/')) {
        const project = phase4Project(env);
        if (!project) return problem('session_unavailable', 503);
        env = { ...env, ...project };
      }
      if (url.pathname === sessionPath) return handleSession(request, env, rateLimits?.signIn ?? (() => signInLimit('unattributed')));
      if (url.pathname === profilePath || url.pathname === operationalCasePath) return handleIdentityApi(request, env);
      if (url.pathname === notificationsPath) return handleNotificationsApi(request, env);
      if (url.pathname === lifecyclePath) return handleLifecycleApi(request, env);
      if (url.pathname === workspaceDataPath) return handleWorkspaceApi(request, env);
      if (url.pathname === uxMonitoringPath) return handleUxMonitoring(request, env);
      if (url.pathname === uxLogPath) return handleUxDatabase(request, env, rateLimits?.databaseClient);
      if (url.pathname !== decisionPath) {
        return url.pathname.startsWith('/api/') ? problem('not_found', 404) : env.ASSETS.fetch(request);
      }
      if (request.method !== 'POST') return json({ code: 'method_not_allowed' }, 405, { allow: 'POST' });
      if (!sameOrigin(request)) return problem('origin_forbidden', 403);
      if (!isJson(request)) {
        return problem('json_required', 415);
      }
      const authorization = await authorizeSession(request, env, 'analysis');
      if ('response' in authorization) return authorization.response;
      const apiKey = providerName === 'groq' ? env.GROQ_API_KEY : env.GEMINI_API_KEY;
      const model = providerName === 'groq' ? env.GROQ_MODEL : env.GEMINI_MODEL;
      const enabled = env.ANALYSIS_ENABLED === 'true' && apiKey && model;

      let stage = rateLimits?.analysisClient ? 'client_rate_limit' : 'request_validation';
      let providerSignal: AbortSignal | undefined;
      let attempt = 1;
      let schemaFallback = false;
      let activeScope: string | undefined;
      let caseReview: ReturnType<typeof prepareCaseReview> | undefined;
      try {
        if (rateLimits?.analysisClient && !await rateLimits.analysisClient()) return problem('rate_limited', 429, 60);
        stage = 'request_validation';
        const body = await readJson(request);
        const allowed = env.operationalDataset ? ['proposal', 'engineId', 'alertId', 'mode'] : ['proposal', 'engineId', 'mode'];
        if (!body || Object.keys(body).some(field => !allowed.includes(field))
          || (body.mode !== undefined && body.mode !== 'evaluate' && body.mode !== 'suggest')
          || (body.mode === 'suggest' ? body.proposal !== undefined : typeof body.proposal !== 'string')
          || typeof body.engineId !== 'string' || !recordIdPattern.test(body.engineId)
          || (body.alertId !== undefined && (typeof body.alertId !== 'string' || !recordIdPattern.test(body.alertId)))) {
          return problem('invalid_request', 400);
        }
        if (!env.operationalDataset && !isSimulationEngine(body.engineId)) return problem('invalid_request', 400);
        const mode = body.mode;
        const proposal = typeof body.proposal === 'string' ? body.proposal : undefined;
        if (proposal !== undefined) {
          const issue = validateProposal(proposal);
          if (issue) return problem(issue, 400);
        }

        if (!mode && !enabled) return problem('analysis_disabled', 503);
        const scope = authorization.session.storageScope;
        if (inFlight.has(scope)) return problem('analysis_in_progress', 409);
        activeScope = scope;
        inFlight.add(scope);
        if (rateLimits?.analysisLocation) {
          stage = 'location_rate_limit';
          if (!await rateLimits.analysisLocation()) return problem('rate_limited', 429, 60);
        }

        stage = 'request_context';
        let context: AnalysisInput['context'] | undefined;
        if (env.operationalDataset) {
          const workspace = await loadWorkspaceData(request, env, authorization.session.proof, body.alertId);
          if (workspace.response) return workspace.response;
          context = workspaceDecisionContext(workspace.data, body.engineId, body.alertId);
        } else if (isSimulationEngine(body.engineId)) {
          context = makeContext(body.engineId);
        }
        if (!context) return problem('not_found', 404);
        if (mode) caseReview = prepareCaseReview(context, proposal);
        if (!apiKey || !model || !enabled) return caseReview ? json(caseReview.response(undefined, 'analysis_disabled')) : problem('analysis_disabled', 503);
        if (caseReview && !caseReview.input.approaches.length) return json(caseReview.response(undefined, 'no_review_options'));
        stage = validationStage;
        providerSignal = AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]);
        providerSignal.throwIfAborted();
        const generate = provider(apiKey, model);
        if (proposal !== undefined) {
          const rawClassification = await generate.classify({
            proposal: proposal.trim(), scenario: env.operationalDataset ? context.description : engineContexts[body.engineId as SimulationEngineId].description,
          }, providerSignal);
          providerSignal.throwIfAborted();
          const classification = parseProposalClassification(rawClassification);
          if (!classification) throw new ProviderError('invalid_ai_response', undefined, 'classification_shape');
          if (classification !== 'assessment_ready') return problem(classification, 422);
        }

        if (caseReview) {
          stage = providerStage;
          const raw = await generate({ proposal: proposal?.trim(), mode, context, review: caseReview.input }, providerSignal);
          providerSignal.throwIfAborted();
          stage = 'response_validation';
          const selection = caseReview.parse(raw);
          if (!selection) throw new ProviderError('invalid_ai_response', undefined, 'answer_json');
          return json(caseReview.response(selection));
        }

        const allowedIds = new Set(context.evidence.map(item => item.id));
        let retryReason: string | undefined;
        while (true) {
          stage = providerStage;
          providerSignal.throwIfAborted();
          let raw: unknown;
          try {
            raw = await generate({ proposal: proposal?.trim(), context }, providerSignal, attempt > 1, schemaFallback, retryReason);
          } catch (error) {
            if (attempt !== 1 || providerSignal.aborted || !(error instanceof ProviderError)
              || error.code !== 'invalid_ai_response' || !['answer_json', 'invalid_parts', 'token_limit', 'response_json', 'schema_validation'].includes(error.validationReason ?? '')) throw error;
            console.warn('maintenance_analysis_failure', {
              component: providerName, stage, category: 'invalid_response', timedOut: false, attempt,
              upstreamStatus: error.upstreamStatus, validationReason: error.validationReason, regenerating: true,
            });
            schemaFallback = providerName === 'groq' && error.validationReason === 'schema_validation';
            retryReason = error.validationReason;
            attempt++;
            continue;
          }
          providerSignal.throwIfAborted();
          stage = 'response_validation';
          let validationReason = 'analysis_shape';
          const result = parseAnalysis(raw, allowedIds, reason => { validationReason = reason; });
          if (result) {
            const evidence = context.evidence.filter(item => result.evidenceIds.includes(item.id));
            if (result.disposition !== 'supported-for-review' || evidence.some(item => supportsReview(context, item))) {
              return json({ ...result, evidence, repairEffect: 'unknown' });
            }
            validationReason = 'illustrative_support';
          }
          const regenerating = attempt === 1 && !providerSignal.aborted;
          console.warn('maintenance_analysis_failure', {
            component: providerName, stage, category: 'invalid_response', timedOut: false, validationReason, attempt, regenerating,
          });
          if (!regenerating) return problem('invalid_ai_response', 502);
          retryReason = validationReason;
          attempt++;
        }
      } catch (error) {
        if (error instanceof BadRequest) {
          const status = error.message === 'payload_too_large' ? 413 : error.message === 'request_timeout' ? 408 : 400;
          return problem(error.message, status);
        }
        if (!request.signal.aborted) {
          const timedOut = providerSignal?.aborted === true;
          const component = stage === providerStage || stage === validationStage || stage === 'response_validation' ? providerName
            : stage === 'client_rate_limit' || stage === 'location_rate_limit' ? 'rate_limiter' : 'application';
          const upstreamStatus = error instanceof ProviderError ? error.upstreamStatus : undefined;
          let category = 'unexpected_error';
          if (timedOut) category = 'timeout';
          else if (error instanceof ProviderRequestError) category = error.category;
          else if (error instanceof ProviderError && error.code === 'provider_quota') category = 'quota';
          else if (error instanceof ProviderError && error.code === 'invalid_ai_response') category = 'invalid_response';
          else if (upstreamStatus !== undefined) category = 'http_error';
          console.warn('maintenance_analysis_failure', {
            component, stage, category, timedOut,
            ...(upstreamStatus !== undefined && { upstreamStatus }),
            ...(error instanceof ProviderError && error.validationReason && { validationReason: error.validationReason }),
            ...(stage !== validationStage && error instanceof ProviderError && error.code === 'invalid_ai_response' && { attempt, regenerating: false }),
          });
        }
        if (caseReview && !request.signal.aborted) {
          const code = stage === validationStage ? 'validation_unavailable' : error instanceof ProviderError ? error.code : 'provider_unavailable';
          return json(caseReview.response(undefined, code));
        }
        if (error instanceof ProviderError && error.code === 'provider_quota') return problem(error.code, 429);
        if (error instanceof ProviderError && error.upstreamStatus === 503) return problem('provider_temporarily_unavailable', 503, 15);
        if (stage === validationStage) return problem('validation_unavailable', 503);
        if (error instanceof ProviderError && error.code === 'invalid_ai_response') return problem(error.code, 502);
        return problem('provider_unavailable', 503);
      } finally {
        if (activeScope) inFlight.delete(activeScope);
      }
    },
  };
}
