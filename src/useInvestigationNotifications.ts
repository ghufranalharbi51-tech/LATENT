import { useCallback, useEffect, useRef, useState } from 'react';
import { profileContextHeader } from '../shared/identity-contract';
import { isNotificationTime, notificationsPath, readNotificationFeed, type NotificationFeed } from '../shared/notifications';
import { checkSessionResponse } from './sessionClient';

type State = { phase: 'loading' | 'disabled' | 'unavailable' } | { phase: 'available'; feed: NotificationFeed };

async function requestNotifications(scope: string, controller: AbortController, id?: string) {
  const response = await fetch(notificationsPath, {
    credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(17_000)]),
    headers: { [profileContextHeader]: scope, ...(id && { 'content-type': 'application/json' }) },
    ...(id && { method: 'PATCH', body: JSON.stringify({ id }) }),
  });
  const data = await response.json();
  if (!controller.signal.aborted && !response.ok) checkSessionResponse(response, data?.code);
  return { response, data };
}

export function useInvestigationNotifications(scope?: string) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [marking, setMarking] = useState<string>();
  const [error, setError] = useState('');
  const reader = useRef<AbortController>(undefined);
  const writer = useRef<AbortController>(undefined);
  const configured = useRef(true);
  const refresh = useCallback(async () => {
    if (!scope) return;
    reader.current?.abort();
    const controller = new AbortController();
    reader.current = controller;
    try {
      const { response, data } = await requestNotifications(scope, controller);
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        configured.current = false;
        setState({ phase: 'disabled' });
        return;
      }
      const feed = response.ok ? readNotificationFeed(data) : undefined;
      setState(feed ? { phase: 'available', feed } : { phase: 'unavailable' });
    } catch {
      if (!controller.signal.aborted) setState({ phase: 'unavailable' });
    }
  }, [scope]);

  useEffect(() => {
    if (!scope) return;
    configured.current = true;
    setMarking(undefined);
    void refresh();
    const check = () => {
      if (configured.current && document.visibilityState === 'visible' && !writer.current) void refresh();
    };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
      reader.current?.abort();
      writer.current?.abort();
      writer.current = undefined;
    };
  }, [scope, refresh]);

  async function markRead(id: string) {
    if (!scope || writer.current) return;
    const controller = new AbortController();
    writer.current = controller;
    setMarking(id);
    setError('');
    reader.current?.abort();
    try {
      const { response, data } = await requestNotifications(scope, controller, id);
      if (controller.signal.aborted) return;
      if (!response.ok || !isNotificationTime(data?.readAt)) {
        setError(response.status === 404 ? 'This notification is no longer available.' : 'Could not mark the notification as read.');
      }
      await refresh();
    } catch {
      if (!controller.signal.aborted) {
        setError('Read status could not be confirmed. Refresh the notifications to check.');
        await refresh();
      }
    } finally {
      if (writer.current === controller) writer.current = undefined;
      if (!controller.signal.aborted) setMarking(undefined);
    }
  }

  return { state, refresh, markRead, marking, error };
}
