import { Readable } from 'node:stream';
import { preview } from 'vite';
import { handleVercelRequest } from '../server/vercel-api.ts';
import { phase4Project } from '../worker/phase4-project.ts';

const env = process.env;
const host = '127.0.0.1';
const port = 8787;
const origin = `http://${host}:${port}`;

if (env.LATENT_PHASE4_PROJECT_REF !== 'jwtghqstylaanhwizhgc' || !phase4Project(env)) {
  throw new Error('Configure the dedicated LATENT Phase 4 bindings in docs/phase4/local-demo.md.');
}
const providerReady = env.AI_PROVIDER === 'groq'
  ? env.GROQ_API_KEY && env.GROQ_MODEL === 'openai/gpt-oss-20b'
  : env.AI_PROVIDER === 'gemini' && env.GEMINI_API_KEY && /^gemini-[a-z0-9.-]{1,70}$/.test(env.GEMINI_MODEL ?? '');
if (env.ANALYSIS_ENABLED !== 'true' || !providerReady) {
  throw new Error('Set ANALYSIS_ENABLED=true and configure the selected Groq or Gemini provider.');
}

const server = await preview({
  configFile: false,
  preview: { host, port, strictPort: true },
  plugins: [{
    name: 'latent-local-demo',
    configurePreviewServer({ middlewares }) {
      middlewares.use(async (incoming, outgoing, next) => {
        if (!incoming.url?.startsWith('/api/')) return next();
        const controller = new AbortController();
        outgoing.once('close', () => {
          if (!outgoing.writableEnded) controller.abort();
        });
        try {
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (value === undefined || name === 'x-forwarded-proto' || name === 'x-vercel-forwarded-for') continue;
            headers.set(name, Array.isArray(value) ? value.join(', ') : value);
          }
          const method = incoming.method ?? 'GET';
          const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming);
          const request = new Request(new URL(incoming.url, origin), {
            method, headers, signal: controller.signal, ...(body && { body, duplex: 'half' }),
          });
          const result = await handleVercelRequest(request);
          const contents = Buffer.from(await result.arrayBuffer());
          outgoing.statusCode = result.status;
          for (const [name, value] of result.headers) {
            if (name !== 'set-cookie') outgoing.setHeader(name, value);
          }
          const cookies = result.headers.getSetCookie();
          if (cookies.length) outgoing.setHeader('set-cookie', cookies);
          outgoing.end(contents);
        } catch {
          outgoing.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          outgoing.end(JSON.stringify({ code: 'local_runtime_error' }));
        }
      });
    },
  }],
});
server.printUrls();
