import { createApi, type ApiEnv } from '../worker/api.ts';
import { createSignInLimiter } from '../worker/session.ts';
import { groqProvider } from '../worker/provider.ts';

type RuntimeEnvironment = Omit<ApiEnv, 'ASSETS'> & { AI_PROVIDER?: string };

const geminiApi = createApi();
const groqApi = createApi(groqProvider, undefined, 'groq');

export function createVercelApi(env: RuntimeEnvironment) {
  const allowAttempt = createSignInLimiter();
  const provider = env.AI_PROVIDER ?? 'gemini';
  const api = provider === 'groq' ? groqApi : geminiApi;
  const bindings = {
    ANALYSIS_ENABLED: provider === 'gemini' || provider === 'groq' ? env.ANALYSIS_ENABLED : undefined,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GEMINI_MODEL: env.GEMINI_MODEL,
    GROQ_API_KEY: env.GROQ_API_KEY,
    GROQ_MODEL: env.GROQ_MODEL,
    SUPABASE_URL: env.SUPABASE_URL,
    SUPABASE_SECRET_KEY: env.SUPABASE_SECRET_KEY,
    SUPABASE_AUTH_KEY: env.SUPABASE_AUTH_KEY,
    LATENT_EVALUATOR_IDS: env.LATENT_EVALUATOR_IDS,
    LATENT_PHASE4_MODE: env.LATENT_PHASE4_MODE,
    LATENT_PHASE4_PROJECT_REF: env.LATENT_PHASE4_PROJECT_REF,
    LATENT_PHASE3_PROJECT_REF: env.LATENT_PHASE3_PROJECT_REF,
    LATENT_PHASE4_AUTH_KEY: env.LATENT_PHASE4_AUTH_KEY,
    LATENT_PHASE4_SECRET_KEY: env.LATENT_PHASE4_SECRET_KEY,
    LATENT_PHASE4_DATASET: env.LATENT_PHASE4_DATASET,
    LATENT_PHASE4_WORKSPACE_SOURCE: env.LATENT_PHASE4_WORKSPACE_SOURCE,
    LATENT_PHASE4_ASSIGNMENT_AVAILABILITY: env.LATENT_PHASE4_ASSIGNMENT_AVAILABILITY,
    LATENT_PHASE4_INVESTIGATION_LIFECYCLE: env.LATENT_PHASE4_INVESTIGATION_LIFECYCLE,
    LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS: env.LATENT_PHASE4_INVESTIGATION_NOTIFICATIONS,
    LATENT_PHASE4_ENGINEER_RECOMMENDATIONS: env.LATENT_PHASE4_ENGINEER_RECOMMENDATIONS,
    // Vercel serves static files from dist. Only API routes enter this handler.
    ASSETS: { fetch: () => Promise.resolve(new Response(null, { status: 404 })) },
  };
  return (request: Request) => {
    const url = new URL(request.url);
    // Vercel's Node bridge can construct an HTTP URL after terminating HTTPS.
    if (url.protocol === 'http:' && request.headers.get('x-forwarded-proto') === 'https') {
      url.protocol = 'https:';
      request = new Request(url, request);
    }
    return api.fetch(request, bindings, {
      signIn: () => allowAttempt(request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim().slice(0, 64) || 'unattributed'),
    });
  };
}

export const handleVercelRequest = createVercelApi(process.env);
