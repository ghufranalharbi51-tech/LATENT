import { contrastErrorThreshold, contrastErrorWindowMs, type ContrastErrorPage, type DwellSignal, type Signal } from './rules.ts';

export type ContrastMode = 'system' | 'on' | 'off';

export function contrastSource(mode: ContrastMode, systemContrast: boolean, errorContrast: boolean) {
  if (mode === 'on') return 'manual-on';
  if (mode === 'off') return 'manual-off';
  if (systemContrast) return 'system';
  return errorContrast ? 'errors' : 'standard';
}

export function contrastErrorPage(signal: Signal | DwellSignal): ContrastErrorPage | undefined {
  switch (signal) {
    case 'login-required':
    case 'login-invalid':
      return 'login';
    case 'proposal-required':
    case 'proposal-invalid':
      return 'decision-assistant';
  }
}

export function recentContrastErrors(previous: readonly number[], now: number) {
  return [...previous.filter(time => now - time <= contrastErrorWindowMs), now].slice(-contrastErrorThreshold);
}

export function createDwellTimer(delayMs: number) {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timeout);
    timeout = undefined;
  }

  function start(onElapsed: () => void) {
    cancel();
    timeout = setTimeout(() => {
      timeout = undefined;
      onElapsed();
    }, delayMs);
  }

  return { cancel, start };
}
