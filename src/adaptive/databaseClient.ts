import { record } from '../../shared/decision-contract';
import {
  maxSnapshotEntries, parseStoredBatches, uxLogPath,
  type StoredBatch, type UxLogSnapshot,
} from '../../shared/ux-log';

import { profileContextHeader } from '../../shared/identity-contract';
import { checkSessionResponse } from '../sessionClient';

const databaseCodes = new Set(['session_required', 'session_unavailable', 'access_denied', 'origin_forbidden', 'rate_limited',
  'database_unavailable', 'database_error', 'snapshot_unconfirmed', 'invalid_request', 'request_timeout', 'payload_too_large', 'json_required']);

async function requestUxLog(method: 'GET' | 'POST', entries?: UxLogSnapshot[], automatic?: { context: string; signal: AbortSignal }) {
  let response: Response;
  try {
    response = await fetch(uxLogPath, {
      method,
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      signal: automatic ? AbortSignal.any([automatic.signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
      ...(method === 'POST' && {
        headers: { 'content-type': 'application/json', ...(automatic && { [profileContextHeader]: automatic.context }) },
        body: JSON.stringify({ entries, ...(automatic && { automatic: true }) }),
      }),
    });
  } catch {
    throw new Error(method === 'POST' ? 'snapshot_unconfirmed' : 'database_unavailable');
  }
  const data = record(await response.json().catch(() => undefined));
  if (!response.ok) {
    if (!automatic) checkSessionResponse(response, data?.code);
    if (typeof data?.code === 'string' && databaseCodes.has(data.code)) throw new Error(data.code);
    if (response.status === 401 || response.status === 403) throw new Error('host_access_denied');
    throw new Error(method === 'POST' && response.status >= 500 ? 'snapshot_unconfirmed' : 'request_failed');
  }
  return data;
}

export async function saveUxLog(entries: UxLogSnapshot[], automatic?: { context: string; signal: AbortSignal }) {
  if (entries.length === 0) throw new Error('no_entries');
  const snapshot = entries.slice(0, maxSnapshotEntries);
  const result = await requestUxLog('POST', snapshot, automatic);
  if (result?.saved !== true || result.count !== snapshot.length) throw new Error('snapshot_unconfirmed');
  return snapshot.length;
}

export async function loadUxLog(): Promise<StoredBatch[]> {
  const data = await requestUxLog('GET');
  const batches = parseStoredBatches(data?.batches);
  if (!batches) throw new Error('request_failed');
  return batches;
}
