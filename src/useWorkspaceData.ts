import { useEffect, useState } from 'react';
import { readWorkspaceSnapshot, workspaceDataPath, type WorkspaceSnapshot } from '../shared/operational-contract';
import { checkSessionResponse } from './sessionClient';

type State = { phase: 'loading' | 'unauthorized' | 'unavailable' } | { phase: 'available'; data: WorkspaceSnapshot };

export function useWorkspaceData(enabled: boolean) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(workspaceDataPath, { credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
          redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]) });
        const raw: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          checkSessionResponse(response, (raw as { code?: unknown } | null)?.code);
          setState({ phase: response.status === 403 ? 'unauthorized' : 'unavailable' });
          return;
        }
        const data = readWorkspaceSnapshot(raw);
        setState(data ? { phase: 'available', data } : { phase: 'unavailable' });
      } catch {
        if (!controller.signal.aborted) setState({ phase: 'unavailable' });
      }
    }
    void read();
    return () => controller.abort();
  }, [enabled, attempt]);
  return { state, refresh() { setAttempt(value => value + 1); }, retry() {
    setState({ phase: 'loading' });
    setAttempt(value => value + 1);
  } };
}
