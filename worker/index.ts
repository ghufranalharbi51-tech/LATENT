import { createApi, type ApiEnv, type ProviderFactory } from './api.ts';

type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };
type Env = ApiEnv & {
  ANALYSIS_PER_CLIENT: Limiter;
  ANALYSIS_PER_LOCATION: Limiter;
};

function cloudflareClientKey(request: Request) {
  return request.headers.get('cf-connecting-ip') ?? 'local';
}

export function createWorker(provider?: ProviderFactory, timeout?: number, clientKey = cloudflareClientKey) {
  const api = createApi(provider, timeout);
  return {
    fetch(request: Request, env: Env): Promise<Response> {
      return api.fetch(request, env, {
        signIn: async () => (await env.ANALYSIS_PER_CLIENT.limit({ key: `sign-in:${clientKey(request)}` })).success,
        analysisClient: async () => (await env.ANALYSIS_PER_CLIENT.limit({ key: clientKey(request) })).success,
        analysisLocation: async () => (await env.ANALYSIS_PER_LOCATION.limit({ key: 'maintenance-analysis' })).success,
        databaseClient: async () => (await env.ANALYSIS_PER_CLIENT.limit({ key: `ux-log:${clientKey(request)}` })).success,
      });
    },
  };
}

export default createWorker();
