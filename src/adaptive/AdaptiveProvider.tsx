import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { contrastErrorPage, contrastSource, recentContrastErrors, type ContrastMode } from './interactionTiming';
import {
  contrastErrorTasks, contrastErrorThreshold, contrastErrorWindowMs, cooldownMs, dwellRules, navigationMoves, navigationWindowMs, pageNames, rules,
  type AdaptivePage, type ContrastErrorPage, type DwellSignal, type EventCategory, type NoticeKind, type Signal,
} from './rules';
import './adaptive.css';
import './high-contrast.css';

const contrastKey = 'latent-contrast-mode';
const contrastQuery = '(prefers-contrast: more)';

type LogEntry = {
  id: number;
  timestamp: string;
  page: AdaptivePage;
  category: EventCategory;
  observed: string;
  offered: string;
  status: 'shown' | 'dismissed';
};

type Notice = {
  id: number;
  kind: NoticeKind;
  page: AdaptivePage;
  title: string;
  guidance: string;
};

type Visit = { page: AdaptivePage; context?: string; time: number };
type EntryInput = Pick<LogEntry, 'page' | 'category' | 'observed' | 'offered'>;

type AdaptiveUx = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  observe: (signal: Signal, scope?: string) => void;
  observeHesitation: (signal: DwellSignal) => void;
  clear: (signal: Signal | DwellSignal) => void;
  visit: (page: AdaptivePage, context?: string) => 'unchanged' | 'changed' | 'navigation-help';
  notice?: Notice;
  dismiss: (id: number) => void;
  log: LogEntry[];
  contrast: boolean;
  contrastMode: ContrastMode;
  setContrastMode: (mode: ContrastMode) => void;
  contrastExplanation: string;
  contrastErrorPage?: ContrastErrorPage;
};

const Context = createContext<AdaptiveUx | null>(null);

function readContrastMode(): ContrastMode {
  try {
    const value = localStorage.getItem(contrastKey);
    if (value === 'on' || value === 'off') return value;
  } catch {
    // Contrast can still be changed in memory when storage is unavailable.
  }
  return 'system';
}

export function AdaptiveProvider({ children }: { children: ReactNode }) {
  const [enabled, updateEnabled] = useState(true);
  const [contrastMode, updateContrastMode] = useState(readContrastMode);
  const [systemContrast, setSystemContrast] = useState(() => window.matchMedia(contrastQuery).matches);
  const [errorContrast, setErrorContrast] = useState<ContrastErrorPage>();
  const [notice, setNotice] = useState<Notice>();
  const [log, setLog] = useState<LogEntry[]>([]);
  const sequence = useRef(0);
  const location = useRef<Visit | undefined>(undefined);
  const visits = useRef<Visit[]>([]);
  const hits = useRef(new Map<string, number[]>());
  const cooldowns = useRef(new Map<string, number>());
  const contrastErrors = useRef(new Map<ContrastErrorPage, number[]>());

  const source = contrastSource(contrastMode, systemContrast, Boolean(errorContrast));
  const contrast = source === 'manual-on' || source === 'system' || source === 'errors';
  const recentErrors = errorContrast ? `${contrastErrorThreshold} ${contrastErrorTasks[errorContrast]} within ${contrastErrorWindowMs / 1_000} seconds` : '';
  const contrastExplanation = source === 'errors'
    ? `High contrast turned on after ${recentErrors}. You can keep standard contrast at any time.`
    : source === 'system'
      ? 'High contrast is on because your system requests more contrast.'
      : source === 'manual-on'
        ? 'High contrast is on by your choice.'
        : source === 'manual-off'
          ? systemContrast ? 'High contrast is off by your choice. Your system requests more contrast.' : 'High contrast is off by your choice.'
          : 'Standard contrast follows your system setting. Repeated form errors can also turn on high contrast.';

  const append = useCallback((data: EntryInput) => {
    const entry: LogEntry = { ...data, id: ++sequence.current, timestamp: new Date().toISOString(), status: 'shown' };
    setLog(old => [entry, ...old].slice(0, 50));
    return entry.id;
  }, []);

  const show = useCallback((key: string, now: number, kind: NoticeKind, title: string, guidance: string, event: Omit<EntryInput, 'offered'>) => {
    if ((cooldowns.current.get(key) ?? -Infinity) + cooldownMs > now) return false;
    cooldowns.current.set(key, now);
    const id = append({ ...event, offered: `${title}. ${guidance}` });
    setNotice({ id, kind, page: event.page, title, guidance });
    return true;
  }, [append]);

  const visit = useCallback<AdaptiveUx['visit']>((page, context) => {
    const previous = location.current;
    if (previous?.page === page && previous.context === context) return 'unchanged';
    const now = performance.now();
    const next = { page, context, time: now };
    location.current = next;
    setNotice(undefined);
    if (!enabled || previous?.page === page) return 'changed';
    if (previous) hits.current.delete(`notifications-toggle:${previous.page}:`);
    const recent = [...visits.current, next].slice(-(navigationMoves + 1));
    visits.current = recent;
    if (recent.length < navigationMoves + 1 || now - recent[1].time > navigationWindowMs) return 'changed';

    const first = recent[0].page;
    const second = recent[1].page;
    if (first === 'login' || second === 'login' || first === second ||
        !recent.every((entry, index) => entry.page === (index % 2 === 0 ? first : second))) return 'changed';

    const alertPages: AdaptivePage[] = ['alert-details', 'alert-history', 'alert-evidence'];
    const alertNavigation = alertPages.includes(first) && alertPages.includes(second);
    const guidance = alertNavigation
      ? page === 'alert-details'
        ? 'Alert Details shows the active alert. Alert History contains earlier cases and recorded outcomes.'
        : 'Historical records contain earlier cases. Use the shortcut to return to the related active alert.'
      : `${pageNames[page]} is the current page. The sidebar links open the view for the selected engine or alert.`;
    const offered = show(`navigation:${[first, second].sort().join(':')}`, now, 'navigation', 'Find the right view', guidance, {
      page, category: 'Navigation',
      observed: `Four alternating navigation steps between ${pageNames[first]} and ${pageNames[second]} within 30 seconds.`,
    });
    visits.current = [next];
    return offered ? 'navigation-help' : 'changed';
  }, [enabled, show]);

  const observe = useCallback((signal: Signal, scope = '') => {
    if (!enabled) return;
    const page = location.current?.page ?? 'login';
    const key = `${signal}:${page}:${scope}`;
    const now = performance.now();
    const errorPage = contrastErrorPage(signal);
    if (errorPage === page && contrastMode === 'system' && !systemContrast && !errorContrast) {
      const errors = recentContrastErrors(contrastErrors.current.get(errorPage) ?? [], now);
      contrastErrors.current.set(errorPage, errors);
      if (errors.length === contrastErrorThreshold) setErrorContrast(errorPage);
    }
    if ((cooldowns.current.get(key) ?? -Infinity) + cooldownMs > now) return;
    const rule = rules[signal];
    const attempts = [...(hits.current.get(key) ?? []).filter(time => now - time <= rule.windowMs), now];
    if (attempts.length < rule.count) {
      hits.current.set(key, attempts);
      return;
    }

    hits.current.delete(key);
    show(key, now, signal, rule.title, rule.guidance, { page, category: rule.category, observed: rule.observed });
  }, [contrastMode, enabled, errorContrast, show, systemContrast]);

  const observeHesitation = useCallback((signal: DwellSignal) => {
    const rule = dwellRules[signal];
    if (!enabled || location.current?.page !== rule.page) return;
    show(`${signal}:${rule.page}:`, performance.now(), signal, rule.title, rule.guidance, {
      page: rule.page,
      category: 'Hesitation',
      observed: `Possible hesitation. The empty ${rule.field} field stayed focused for ${rule.delayMs / 1_000} seconds without input.`,
    });
  }, [enabled, show]);

  function clear(signal: Signal | DwellSignal) {
    const page = location.current?.page ?? 'login';
    hits.current.delete(`${signal}:${page}:`);
    const errorPage = contrastErrorPage(signal);
    if (errorPage && errorPage === page) contrastErrors.current.delete(errorPage);
    setNotice(current => current?.kind === signal && current.page === page ? undefined : current);
  }

  function dismiss(id: number) {
    setNotice(current => current?.id === id ? undefined : current);
    setLog(current => current.map(entry => entry.id === id ? { ...entry, status: 'dismissed' } : entry));
  }

  function setEnabled(value: boolean) {
    hits.current.clear();
    cooldowns.current.clear();
    contrastErrors.current.clear();
    setErrorContrast(undefined);
    visits.current = location.current ? [{ ...location.current, time: performance.now() }] : [];
    setNotice(undefined);
    updateEnabled(value);
  }

  function setContrastMode(mode: ContrastMode) {
    contrastErrors.current.clear();
    setErrorContrast(undefined);
    updateContrastMode(mode);
    try {
      localStorage.setItem(contrastKey, mode);
    } catch {
      // The current preference remains usable in memory.
    }
  }

  useEffect(() => {
    const preference = window.matchMedia(contrastQuery);
    const apply = () => setSystemContrast(preference.matches);
    preference.addEventListener('change', apply);
    apply();
    return () => preference.removeEventListener('change', apply);
  }, []);

  const lastContrast = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = lastContrast.current;
    if (previous === source) return;
    lastContrast.current = source;
    if (!previous && source === 'standard') return;

    let observed: string;
    if (source === 'errors' && errorContrast) {
      observed = `${recentErrors}.`;
    } else if (source === 'system') {
      observed = 'The system reported prefers-contrast: more.';
    } else if (source === 'standard') {
      observed = 'The system uses standard contrast and no task-based override is active.';
    } else {
      observed = 'The manual high-contrast control was set.';
    }
    append({
      page: source === 'errors' && errorContrast ? errorContrast : location.current?.page ?? 'login',
      category: 'Accessibility', observed, offered: contrastExplanation,
    });
  }, [append, contrastExplanation, errorContrast, recentErrors, source]);

  return (
    <Context.Provider value={{
      enabled, setEnabled, observe, observeHesitation, clear, visit, notice, dismiss, log,
      contrast, contrastMode, setContrastMode, contrastExplanation,
      contrastErrorPage: source === 'errors' ? errorContrast : undefined,
    }}>
      <div className="adaptive-root" data-high-contrast={contrast}>{children}</div>
    </Context.Provider>
  );
}

export function useAdaptiveUx() {
  const controls = useContext(Context);
  if (!controls) throw new Error('Adaptive UX requires its provider.');
  return controls;
}
