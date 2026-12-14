import { useCallback, useEffect, useMemo, useRef, type FocusEvent } from 'react';
import { useAdaptiveUx } from './AdaptiveProvider';
import { createDwellTimer } from './interactionTiming';
import { dwellRules, type DwellSignal } from './rules';

export function useTaskDwell(task: DwellSignal, eligible: boolean) {
  const { enabled, observeHesitation } = useAdaptiveUx();
  const target = useRef<HTMLElement | null>(null);
  const timer = useMemo(() => createDwellTimer(dwellRules[task].delayMs), [task]);

  const restart = useCallback(() => {
    timer.cancel();
    const field = target.current;
    if (!enabled || !eligible || !field) return;

    const isActive = () => field.isConnected && document.activeElement === field
      && document.visibilityState === 'visible' && document.hasFocus();

    if (isActive()) {
      timer.start(() => {
        if (isActive()) observeHesitation(task);
      });
    }
  }, [eligible, enabled, observeHesitation, task, timer]);

  useEffect(() => {
    restart();
    document.addEventListener('visibilitychange', restart);
    window.addEventListener('blur', timer.cancel);
    window.addEventListener('focus', restart);
    return () => {
      timer.cancel();
      document.removeEventListener('visibilitychange', restart);
      window.removeEventListener('blur', timer.cancel);
      window.removeEventListener('focus', restart);
    };
  }, [restart, timer]);

  return {
    onFocus(event: FocusEvent<HTMLElement>) {
      target.current = event.currentTarget;
      restart();
    },
    onBlur() {
      target.current = null;
      timer.cancel();
    },
    onInput: restart,
    cancel: timer.cancel,
  };
}
