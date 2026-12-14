import { profileContext, profileContextHeader } from '../shared/identity-contract.ts';
import { record } from '../shared/decision-contract.ts';
import { readUxMonitoring } from '../shared/ux-monitoring.ts';
import { json, problem, sameOrigin } from './request.ts';
import { authorizeSession, operationalRpc, identityProblem, type SessionEnv } from './session.ts';

export async function handleUxMonitoring(request: Request, env: SessionEnv) {
  if (!env.operationalSimulation || env.operationalDataset !== 'phase4_development') return problem('not_found',404);
  if (request.method !== 'GET') return json({code:'method_not_allowed'},405,{allow:'GET'});
  if (!sameOrigin(request)) return problem('origin_forbidden',403);
  if (new URL(request.url).search) return problem('invalid_request',400);
  const auth = await authorizeSession(request,env,'storage');
  if ('response' in auth) return auth.response;
  const {info,proof} = auth.session;
  if (info.mode !== 'operational') return problem('not_found',404);
  if (info.identity.status !== 'authorized') return identityProblem(info.identity.status);
  const profile = info.identity.profile;
  if (profile.role !== 'supervisor') return problem('forbidden',403);
  if (request.headers.get(profileContextHeader) !== profileContext(profile)) return problem('identity_changed',409);
  try {
    const raw = record(await operationalRpc(request,env,proof,'latent_phase4_ux_monitoring',{p_expected_staff:profile.staffId}));
    const data = raw?.status === 'available' ? readUxMonitoring(raw) : undefined;
    if (data) return json(data);
    if (raw?.status === 'forbidden') return problem('forbidden',403);
    if (raw?.status === 'identity_changed') return problem('identity_changed',409);
    if (raw?.status === 'not_found') return problem('not_found',404);
    if (raw?.status === 'expired' || raw?.status === 'unlinked' || raw?.status === 'unauthorized' || raw?.status === 'disabled') return identityProblem(raw.status);
    return problem('monitoring_unavailable',503);
  } catch { return problem('monitoring_unavailable',503); }
}
