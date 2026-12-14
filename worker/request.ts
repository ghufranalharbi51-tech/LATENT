import { record } from '../shared/decision-contract.ts';

export class BadRequest extends Error {}

export async function readJson(request: Request, maxBytes = 12_000) {
  const length = request.headers.get('content-length');
  if (length !== null && Number(length) > maxBytes) throw new BadRequest('payload_too_large');
  const reader = request.body?.getReader();
  if (!reader) throw new BadRequest('invalid_request');

  const deadline = AbortSignal.timeout(3000);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener('abort', cancel, { once: true });
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > maxBytes) {
        cancel();
        throw new BadRequest('payload_too_large');
      }
      bytes.set(value, offset);
      offset += value.length;
    }
    if (deadline.aborted) throw new BadRequest('request_timeout');
    return record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))));
  } catch (error) {
    if (error instanceof BadRequest) throw error;
    throw new BadRequest('invalid_request');
  } finally {
    deadline.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  return origin === new URL(request.url).origin || (origin === null && request.method === 'GET'
    && request.headers.get('sec-fetch-site') === 'same-origin');
}

export function isJson(request: Request) {
  return request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json';
}

export function json(body: unknown, status = 200, headers?: HeadersInit) {
  const resultHeaders = new Headers(headers);
  resultHeaders.set('cache-control', 'no-store');
  resultHeaders.set('x-content-type-options', 'nosniff');
  return Response.json(body, { status, headers: resultHeaders });
}

export function problem(code: string, status: number, retry?: number) {
  return json({ code }, status, retry ? { 'retry-after': String(retry) } : undefined);
}
