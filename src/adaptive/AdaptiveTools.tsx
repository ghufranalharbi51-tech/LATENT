import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ChartNoAxesCombined, ChevronDown, Database, Lightbulb, LogOut, SlidersHorizontal, SunMoon, X } from 'lucide-react';
import { useAdaptiveUx } from './AdaptiveProvider';
import {
  contrastErrorThreshold, contrastErrorWindowMs, dwellRules, pageNames, type AdaptivePage, type ContrastErrorPage, type NoticeKind,
} from './rules';
import type { StoredBatch } from '../../shared/ux-log';
import { loadUxLog, saveUxLog } from './databaseClient';

const timeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'medium' });
const databaseErrors = new Map([
  ['access_denied', 'Your account cannot access these snapshots.'],
  ['origin_forbidden', 'Access to study snapshots was denied.'],
  ['session_required', 'Sign in to use study storage.'],
  ['session_unavailable', 'Could not verify your session. Your local log is still visible.'],
  ['rate_limited', 'Too many database requests. Wait a minute and try again.'],
  ['database_unavailable', 'Study database unavailable. Your session log is still visible.'],
  ['database_error', 'The study database could not complete the request. Try again later.'],
  ['snapshot_unconfirmed', 'LATENT could not confirm the save. Check saved snapshots before saving again.'],
  ['host_access_denied', 'Access to the hosted Preview was denied. Sign in to the Preview and try again.'],
]);
type DatabaseAction = 'save' | 'load';
type DatabaseFeedback = { message: string; error?: string; retry?: DatabaseAction };

export function AdaptiveTools({ placement, researchContext, onSignOut, signingOut, monitoringHref }: {
  placement: 'sidebar' | 'login'; researchContext?: string; onSignOut?: () => void; signingOut?: boolean; monitoringHref?: string;
}) {
  const { enabled, setEnabled, log, contrast, contrastMode, setContrastMode, contrastExplanation, contrastErrorPage } = useAdaptiveUx();
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const databaseRequest = useRef(false);
  const [databaseBusy, setDatabaseBusy] = useState<DatabaseAction>();
  const [databaseFeedback, setDatabaseFeedback] = useState<DatabaseFeedback>();
  const [storedBatches, setStoredBatches] = useState<StoredBatch[]>([]);
  const databaseStatusId = useId();
  const [consent, setConsent] = useState(false);
  const [automaticStatus, setAutomaticStatus] = useState('');
  const [completedSaves, setCompletedSaves] = useState(0);
  const attempted = useRef(new Set<number>());
  const sessionRequest = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRequest.current?.abort(), [researchContext]);

  useEffect(() => {
    if (!consent || !researchContext) return;
    const newEvents = log.filter(entry => !attempted.current.has(entry.id)).slice(0, 20);
    if (newEvents.length === 0) return;
    const delay = window.setTimeout(() => {
      if (sessionRequest.current || databaseRequest.current) return;
      const controller = new AbortController();
      sessionRequest.current = controller;
      newEvents.forEach(entry => attempted.current.add(entry.id));
      void saveUxLog(newEvents.map(({ timestamp, page, category, status, observed }) => ({
        timestamp, page, category, status, observed: category === 'Accessibility' && (observed === '5 proposal validation errors within 60 seconds.' || observed === '5 failed sign-in attempts within 60 seconds.') ? 'Automatic contrast after repeated form errors' : '', offered: '',
      })), { context: researchContext, signal: controller.signal }).then(
        () => { if (!controller.signal.aborted) setAutomaticStatus('New events saved.'); },
        () => { if (!controller.signal.aborted) setAutomaticStatus('Automatic save could not be confirmed. The session log remains available.'); },
      ).finally(() => {
        if (sessionRequest.current !== controller) return;
        sessionRequest.current = null;
        setCompletedSaves(count => count + 1);
      });
    }, 2000);
    return () => window.clearTimeout(delay);
  }, [consent, researchContext, log, databaseBusy, completedSaves]);

  function changeConsent(value: boolean) {
    setConsent(value);
    setAutomaticStatus('');
    if (value) log.forEach(entry => attempted.current.add(entry.id));
    else {
      sessionRequest.current?.abort();
      sessionRequest.current = null;
    }
  }

  async function storageAction(action: DatabaseAction) {
    if (databaseRequest.current || (action === 'save' && !log.length)) return;
    databaseRequest.current = true;
    setDatabaseBusy(action);
    setDatabaseFeedback(undefined);
    try {
      if (action === 'save') {
        const count = await saveUxLog(log.map(({ timestamp, page, category, observed, offered, status }) =>
          ({ timestamp, page, category, observed, offered, status })));
        setDatabaseFeedback({ message: `Snapshot saved to the database with ${count} ${count === 1 ? 'event' : 'events'}.` });
      } else {
        const batches = await loadUxLog();
        setStoredBatches(batches);
        setDatabaseFeedback({ message: batches.length ? 'Saved snapshots retrieved from the database.' : 'No snapshots saved for this evaluator account yet.' });
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : 'request_failed';
      setDatabaseFeedback({
        error: code,
        message: databaseErrors.get(code) ?? 'The database request failed. Your session log is still visible.',
        retry: code === 'snapshot_unconfirmed' ? 'load' : action,
      });
    } finally {
      databaseRequest.current = false;
      setDatabaseBusy(undefined);
    }
  }
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const contrastToggle = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const logId = useId();
  const explanationId = useId();
  const panelId = useId();
  const retryDatabaseAction = databaseFeedback?.retry;
  const toolLabel = contrastErrorPage ? 'Reading tools · Auto'
    : contrast ? (contrastMode === 'system' ? 'High contrast · System' : 'High contrast · Manual') : placement === 'sidebar' ? 'Settings' : 'Preferences';

  useLayoutEffect(() => {
    if (dock) heading.current?.focus();
  }, [dock]);

  function closeTools() {
    setDock(null);
    trigger.current?.focus();
  }

  return (
    <div className={`adaptive-tools adaptive-tools-${placement}`}>
      <button type="button" className="adaptive-tool-trigger" ref={trigger} aria-expanded={Boolean(dock)} aria-controls={dock ? panelId : undefined}
        aria-label={contrast ? 'Preferences, high contrast on' : undefined}
        title={contrast ? contrastExplanation : 'Adaptive guidance, Friction Log, and contrast settings'}
        onClick={() => dock ? closeTools() : setDock(document.getElementById('ux-tools-dock'))}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span className="adaptive-tool-label">{toolLabel}</span>
        <span className="adaptive-tool-label-compact">{placement === 'sidebar' ? 'Settings' : 'Preferences'}</span>
      </button>
      {dock && createPortal(<section className="adaptive-tools-dialog ux-workbench" data-placement={placement} id={panelId} aria-labelledby={titleId}
        onKeyDown={event => {
          if (event.key === 'Escape') closeTools();
        }}>
        <header className="adaptive-tools-heading">
          <div><h2 id={titleId} ref={heading} tabIndex={-1}>{placement === 'sidebar' ? 'Settings' : 'Preferences'}</h2></div>
          <button className="close-button adaptive-tool-close" type="button" aria-label="Close reading tools" onClick={closeTools}>
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="adaptive-preferences">
          <div className="adaptive-contrast">
            {placement !== 'sidebar' && <h3>Appearance</h3>}
            <label>{placement === 'sidebar' && <SunMoon size={16} aria-hidden="true" />}<span>High contrast</span>
              <input ref={contrastToggle} type="checkbox" role={placement === 'sidebar' ? 'switch' : undefined} checked={contrast} aria-describedby={explanationId}
                onChange={event => setContrastMode(event.target.checked ? 'on' : 'off')} />
            </label>
            <p id={explanationId} role="status">{contrastExplanation}</p>
            {contrastMode !== 'system' && <button className="adaptive-action" type="button" onClick={() => {
              contrastToggle.current?.focus();
              setContrastMode('system');
            }}>Use system setting</button>}
          </div>
          <div>
            {placement !== 'sidebar' && <h3>Adaptive UX</h3>}
            <label>{placement === 'sidebar' && <Lightbulb size={16} aria-hidden="true" />}<span>Offer contextual guidance</span>
              <input type="checkbox" role={placement === 'sidebar' ? 'switch' : undefined} checked={enabled} aria-describedby={`${panelId}-guidance`} onChange={event => setEnabled(event.target.checked)} />
            </label>
            <p id={`${panelId}-guidance`} className={placement === 'sidebar' ? 'screen-reader-only' : undefined}>Uses specific actions and pauses at empty fields during this session. Typed values are excluded.</p>
          </div>
        </div>
        <details className="adaptive-research">
          <summary>{placement === 'sidebar' && <Database size={16} aria-hidden="true" />}<span>Research Data</span>
            {placement === 'sidebar' ? <ChevronDown className="settings-chevron" size={14} aria-hidden="true" /> : <small> · Friction Log and snapshots</small>}</summary>
          {researchContext && <div className="adaptive-research-consent">
            <label><input type="checkbox" checked={consent} onChange={event => changeConsent(event.target.checked)} /> Automatically save new research events this session</label>
            <p>Stores event types and times under your account. Proposal text, passwords, and other typed values are excluded.</p>
            {automaticStatus && <p role="status">{automaticStatus}</p>}
          </div>}
        <section className="adaptive-log" aria-labelledby={logId}>
          <h3 id={logId}>Friction Log</h3>
          <p>This session log shows when interaction patterns trigger guidance or a contrast setting changes.</p>
          <details className="adaptive-rule-details">
            <summary>Sensing rules</summary>
            <ul>
              <li>Two matching validation or failed submission events within 60 seconds.</li>
              <li>A pause while the empty evaluator email field is focused for {dwellRules['evaluator-email-hesitation'].delayMs / 1_000} seconds
                or the empty maintenance proposal field is focused for {dwellRules['proposal-hesitation'].delayMs / 1_000} seconds.</li>
              <li>{contrastErrorThreshold} failed sign-ins or {contrastErrorThreshold} empty proposal submissions
                within {contrastErrorWindowMs / 1_000} seconds can turn on high contrast. Manual settings take priority.</li>
              <li>Two visits to the same unavailable sensor evidence within 60 seconds.</li>
              <li>Four back-and-forth moves between the same two pages within 30 seconds.</li>
              <li>Six presses of the notification control on one page within 12 seconds.</li>
            </ul>
            <p>Each guidance rule has a 60-second cooldown.</p>
          </details>
          {!log.length ? <p className="adaptive-log-empty" role="status">No adaptive events in this session.</p> : (
            <ol className="adaptive-log-entries" tabIndex={0} aria-label="Recent adaptive events">
              {log.map(entry => (
                <li className="adaptive-log-entry" key={entry.id}>
                  <div className="adaptive-log-meta">
                    <strong>{entry.category}</strong>
                    <span>{entry.status === 'shown' ? 'Shown' : 'Dismissed'}</span>
                  </div>
                  <p>{pageNames[entry.page]} · <time dateTime={entry.timestamp}>{timeFormat.format(new Date(entry.timestamp))}</time></p>
                  <dl><dt>Observed</dt><dd>{entry.observed}</dd><dt>Adaptation</dt><dd>{entry.offered}</dd></dl>
                </li>
              ))}
            </ol>
          )}
        </section>
        {placement === 'sidebar' && <section className="adaptive-log adaptive-database" aria-label="Optional study database">
          <h3>Study database · optional</h3>
          <p>Save up to 20 rule events from this Friction Log. Analysis review ratings, reasons, and typed form values stay in the browser session.</p>
          <div className="adaptive-notice-actions" aria-busy={Boolean(databaseBusy)}>
            <button type="button" className="adaptive-action" disabled={Boolean(databaseBusy) || !log.length}
              onClick={() => void storageAction('save')}>{databaseBusy === 'save' ? 'Saving…' : 'Save snapshot'}</button>
            <button type="button" className="adaptive-action" disabled={Boolean(databaseBusy)}
              onClick={() => void storageAction('load')}>{databaseBusy === 'load' ? 'Loading…' : 'Load saved snapshots'}</button>
          </div>
          {!log.length && <p>Save becomes available after a Friction Log event.</p>}
          <p id={databaseStatusId} className="database-status" role="status" aria-live="polite" aria-atomic="true"
            data-error={Boolean(databaseFeedback?.error)}>
            {databaseBusy === 'save' ? 'Saving snapshot…' : databaseBusy === 'load' ? 'Loading snapshots…' : databaseFeedback?.message}
          </p>
          {retryDatabaseAction && <button type="button" className="adaptive-action" data-database-retry
            disabled={Boolean(databaseBusy) || (retryDatabaseAction === 'save' && !log.length)}
            onClick={() => void storageAction(retryDatabaseAction)}>
            {databaseFeedback?.error === 'snapshot_unconfirmed' ? 'Check saved snapshots' : retryDatabaseAction === 'save' ? 'Retry save' : 'Retry load'}
          </button>}
          {storedBatches.length > 0 && <ol aria-label="Database snapshots">
            {storedBatches.map((batch, index) => <li key={index}>
              <strong>{batch.entries.length} events</strong> · {timeFormat.format(new Date(batch.created_at))}
              <ul>{batch.entries.slice(0, 3).map((entry, i) => <li key={i}>{pageNames[entry.page]} · {entry.category}: {entry.status}</li>)}</ul>
            </li>)}
          </ol>}
        </section>}
        </details>
        {(monitoringHref || onSignOut) && <section className="workspace-settings-session" aria-label="Account">

          {monitoringHref && <a className="quiet-button" href={monitoringHref} onClick={closeTools}><ChartNoAxesCombined size={16} aria-hidden="true" /> UX Monitoring</a>}
          {onSignOut && <button className="quiet-button workspace-sign-out" type="button" disabled={signingOut}
            onClick={onSignOut}><LogOut size={16} aria-hidden="true" /> {signingOut ? 'Signing out…' : 'Sign Out'}</button>}
        </section>}
      </section>, dock)}
    </div>
  );
}

export function AdaptiveContrastNotice({ page, onOverride }: { page: ContrastErrorPage; onOverride: () => void }) {
  const { contrastErrorPage, contrastExplanation, setContrastMode } = useAdaptiveUx();
  if (contrastErrorPage !== page) return null;

  return (
    <aside className="adaptive-notice adaptive-contrast-notice" aria-label="Automatic high contrast">
      <p role="status">{contrastExplanation}</p>
      <button className="adaptive-action" type="button" onClick={() => {
        setContrastMode('off');
        onOverride();
      }}>Keep standard contrast</button>
    </aside>
  );
}

type NoticeAction = { label: string; href: string } | { label: string; onClick: () => void };
type AdaptiveNoticeProps = {
  page: AdaptivePage;
  kinds: readonly NoticeKind[];
  id?: string;
  action?: NoticeAction;
  onDismiss?: () => void;
};

export function AdaptiveNotice({ page, kinds, id, action, onDismiss }: AdaptiveNoticeProps) {
  const { notice, dismiss } = useAdaptiveUx();
  const titleId = useId();
  if (!notice || notice.page !== page || !kinds.includes(notice.kind)) return null;

  return (
    <aside className="adaptive-notice" data-kind={notice.kind} aria-labelledby={titleId} id={id}>
      <div className="adaptive-notice-copy" role="status">
        <strong id={titleId}>{notice.title}</strong>
        <p>{notice.guidance}</p>
      </div>
      <div className="adaptive-notice-actions">
        {action && ('href' in action
          ? <a className="adaptive-action" href={action.href}>{action.label} <ArrowRight size={13} aria-hidden="true" /></a>
          : <button className="adaptive-action" type="button" onClick={action.onClick}>{action.label} <ArrowRight size={13} aria-hidden="true" /></button>)}
        <button className="close-button adaptive-notice-dismiss" type="button" aria-label="Dismiss guidance" onClick={() => {
          dismiss(notice.id);
          onDismiss?.();
        }}><X size={15} aria-hidden="true" /></button>
      </div>
    </aside>
  );
}
