import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Activity, Bell, ClipboardList, History, LayoutDashboard, ChevronRight, Radar, TriangleAlert, UserRound, X } from 'lucide-react';
import AlertDetails, { HistoricalEvidence } from './AlertDetails';
import AlertDirectory from './AlertDirectory';
import { previewEngineers } from './alert-investigation/fixtures';
import { applyInvestigationCommand, unassignedInvestigation, type Investigation, type InvestigationCommand } from './alert-investigation/model';
import AlertHistory from './AlertHistory';
import EngineDetails, { EngineSelector } from './EngineDetails';
import EngineerProfile from './engineer-profile/EngineerProfile';
import { canEditProfile, initialProfileSettings, profileRoute, resolveProfileView, verifiedProfile } from './engineer-profile/model';
import { AdaptiveProvider, useAdaptiveUx } from './adaptive/AdaptiveProvider';
import { AdaptiveNotice, AdaptiveTools } from './adaptive/AdaptiveTools';
import DecisionAssistant from './DecisionAssistant';
import UxMonitoringPage from './ux-monitoring/UxMonitoring';
import Login from './Login';
import { getSession, saveOperationalProfile, SessionRequestError, sessionRequiredEvent, signOut } from './sessionClient';
import { profileContext, type OperationalProfile, type ProfileUpdate } from '../shared/identity-contract';
import type { SessionInfo } from '../shared/session-contract';
import {
  alertDetailsLink, alertDetailsPrefix, alertNavigationLink, assistantLink, assistantPrefix, defaultActiveAlert, engineDetailsLink, engineDetailsPrefix,
  evidenceLink, evidencePrefix, evidenceRecords, historyLink, historyPrefix, resolveAlertRoute, resolveEngineDetailsRoute, resolveHistoryRoute,
} from './detailRoutes';
import { alerts, engineUnit, fleet, hasAlert, type AlertEngine, type Engine } from './fleet';
import FleetOperations from './fleet-operations/FleetOperations';
import { operationalExperience, simulationPresentation, supervisoryActivity, toWorkspaceFleet, workspaceArchive } from './workspaceData';
import InvestigationNotificationList from './InvestigationNotificationList';
import { simulationPersona } from './engineer-profile/simulationPersona';
import { useInvestigationNotifications } from './useInvestigationNotifications';
import { useWorkspaceData } from './useWorkspaceData';
import type { WorkspaceSnapshot } from '../shared/operational-contract';
import { legacySimulationEngine, unresolvedHighPriority } from '../shared/unified-simulation';
import './alert-details.css';
import './decision-assistant.css';
import './workspace-identity.css';

const enginePreference = 'latent-workspace-engine';
const recheckIdentityEvent = 'latent-identity-recheck';
const dashboardSnapshot = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const identityMessages = {
  unlinked: 'Ask your LATENT administrator to link this account to an approved professional record.',
  unauthorized: 'This account has no active authorization for the Phase 4 workspace.',
  disabled: 'This account is disabled. Contact your LATENT administrator.',
  unavailable: 'Could not verify your professional identity. Check the connection and try again.',
};

function initialEngineId() {
  try { return sessionStorage.getItem(enginePreference); }
  catch { return null; }
}

function Workspace({ onSignOut, signingOut, signOutError, identity, saveProfile }: {
  onSignOut: () => void;
  signingOut: boolean;
  signOutError: string;
  identity?: OperationalProfile;
  saveProfile?: (changes: ProfileUpdate) => Promise<void>;
}) {
  const { observe, visit, notice } = useAdaptiveUx();
  const [engineId, setEngineId] = useState(initialEngineId);
  const workspace = useWorkspaceData(Boolean(identity));
  const [lifecycleResult, setLifecycleResult] = useState<{ hash: string; message: string }>();
  const data = workspace.state.phase === 'available' ? workspace.state.data : undefined;
  const notificationInbox = useInvestigationNotifications(identity && data?.provenance.kind === 'operational'
    ? profileContext(identity) : undefined);
  const persistentInbox = data?.provenance.kind === 'operational' && notificationInbox.state.phase !== 'disabled';
  const unread = notificationInbox.state.phase === 'available' ? notificationInbox.state.feed.unread : undefined;

  const presentation = useMemo(() => data && simulationPresentation(data), [data]);
  const connected = useMemo(() => presentation && toWorkspaceFleet(presentation), [presentation]);
  const authorized = useMemo(() => data && toWorkspaceFleet(data), [data]);
  const connectedArchive = useMemo(() => data && workspaceArchive(data), [data]);
  const engines = identity ? connected?.engines ?? [] : fleet;
  const caseAlerts: readonly AlertEngine[] = identity ? connected?.alerts ?? [] : alerts;
  const engine = engines.find(item => item.id === engineId) ?? engines[0];
  const signOutDialog = useRef<HTMLDialogElement>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [investigations, setInvestigations] = useState<Partial<Record<AlertEngine['alert']['id'], Investigation>>>({});
  const [profileSettings, setProfileSettings] = useState(initialProfileSettings);
  const [currentAlertId, setCurrentAlertId] = useState<string>();
  const [hash, setHash] = useState(() => window.location.hash);
  const onEngineDetails = hash.startsWith(engineDetailsPrefix);
  const onAlertDetails = hash === '#alert-details' || hash.startsWith(alertDetailsPrefix);
  const onEvidence = hash.startsWith(evidencePrefix);
  const onHistory = hash.startsWith(historyPrefix);
  const onAssistant = hash.startsWith(assistantPrefix);
  const onMonitoring = hash === '#ux-monitoring';
  const persona = simulationPersona(identity?.datasetKey, identity?.staffId);
  const displayName = persona?.name ?? identity?.name;
  const onProfile = hash === profileRoute || hash.startsWith(`${profileRoute}/`);
  const profile = onProfile ? (identity
    ? resolveProfileView(hash === profileRoute ? hash : '', verifiedProfile(identity, persona))
    : resolveProfileView(hash)) : undefined;
  const activeAlerts = caseAlerts.filter(item => identity
    ? item.record?.currentRead && (item.record.status !== 'closed' || (data?.simulation && unresolvedHighPriority(item.record)))
    : investigations[item.alert.id]?.status !== 2);
  const bellCount = persistentInbox ? unread : activeAlerts.length;
  const inboxBadge = unread === undefined ? 'Investigation notifications' : `Notifications, ${unread} unread`;
  const bellLabel = persistentInbox ? inboxBadge : `Notifications, ${activeAlerts.length} active alerts`;
  const activePage = onMonitoring ? 'ux-monitoring' : onEngineDetails ? 'engine-details' : onAlertDetails ? 'alert-details'
    : onEvidence ? 'alert-evidence' : onHistory ? 'alert-history' : onAssistant ? 'decision-assistant' : onProfile ? 'engineer-profile' : 'dashboard';
  const onDashboard = activePage === 'dashboard';
  const simulation = !identity || data?.simulation || data?.provenance.kind === 'synthetic_training';
  const monitoringAllowed = identity?.role === 'supervisor' && data?.simulation === true && data?.provenance.kind === 'operational';
  const authorizedCases = authorized?.alerts ?? caseAlerts;
  const { alert: routeAlert, engine: alertEngine } = resolveAlertRoute(hash, engines, authorizedCases);
  const { alert: historyAlert, similar: historySimilar } = onHistory ? resolveHistoryRoute(hash, authorizedCases) : {};
  const evidence = onEvidence && !identity ? evidenceRecords.find(record => evidenceLink(record) === hash) : undefined;
  const { engine: engineDetails, sensor: requestedSensor } = onEngineDetails ? resolveEngineDetailsRoute(hash, engines) : {};
  const [assistantRoute, assistantQuery] = hash.split('?', 2);
  const assistantAlertId = new URLSearchParams(assistantQuery).get('alert');
  const assistantBase = onAssistant ? engines.find(item => assistantLink(item) === assistantRoute) : undefined;
  const assistantEngine = assistantAlertId ? caseAlerts.find(item =>
    item.alert.id === assistantAlertId && item.id === assistantBase?.id && item.record?.currentRead) : assistantBase;
  const routeEngine = engineDetails ?? routeAlert ?? alertEngine ?? evidence?.engine ?? assistantEngine ?? historyAlert;
  const selectedEngine = routeEngine ?? engine;
  const fleetContext = routeEngine;
  const selectedAlert = hasAlert(selectedEngine) ? selectedEngine : undefined;
  const detailAlert = routeAlert ?? (hash === '#alert-details' || alertEngine ? selectedAlert : undefined);
  const investigationAlert = onAlertDetails ? detailAlert : undefined;
  const currentAlert = caseAlerts.find(item => item.alert.id === currentAlertId) ?? caseAlerts[0];
  const historyContext = historySimilar && identity ? historyAlert
    : historyAlert ?? (onEvidence ? currentAlert : selectedAlert ?? currentAlert);
  const supervisorProfile = profile?.kind === 'verified' && profile.identity.role === 'supervisor';
  const profileWork = identity && presentation && !supervisorProfile ? operationalExperience(presentation, identity.staffId, caseAlerts) : undefined;
  const supervisorWork = identity && presentation && supervisorProfile ? supervisoryActivity(presentation, identity.staffId, caseAlerts) : undefined;
  const relatedUnit = engineUnit(selectedEngine);
  const noAlertContext = (hash === '#alert-details' || alertEngine) && !detailAlert;
  const alertOverlay = onAlertDetails || onEvidence || onHistory || onAssistant;
  const pageTitle = onMonitoring ? 'UX Monitoring' : onEngineDetails ? 'Engine Analytics' : onAlertDetails ? 'Alert Details'
    : onEvidence ? 'Historical sensor evidence' : onHistory ? 'Investigation Archive'
    : onAssistant ? 'Maintenance Decision Assistant' : onProfile ? supervisorProfile ? 'Supervisor Profile' : 'Engineer Profile' : 'Engine Intelligence Dashboard';
  const pageSummary = onAlertDetails ? 'Training scenario and investigation status.'
    : onEvidence ? evidence && `${evidence.id} / ${evidence.engine.id} · Illustrative case`
    : onAssistant ? 'Review a maintenance proposal using the selected engine’s evidence.'
    : undefined;
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const previousHash = useRef<string | undefined>(undefined);
  const scrollEntry = useRef<string>(undefined);
  const scrollPositions = useRef(new Map<string, number>());
  const notificationArea = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const notificationHeading = useRef<HTMLHeadingElement>(null);

  function updateInvestigation(actorId: string, command: InvestigationCommand) {
    if (identity) return 'Operational investigation editing is unavailable.';
    const alertId = investigationAlert?.alert.id;
    const actor = previewEngineers.find(person => person.id === actorId);
    if (!actor || !alertId) return 'No investigation is available for this preview role.';

    const at = new Date().toISOString();
    const result = applyInvestigationCommand(investigations[alertId] ?? unassignedInvestigation, actor, previewEngineers, command, at);
    if ('error' in result) return result.error;
    setInvestigations(current => {
      const record = current[alertId] ?? unassignedInvestigation;
      const next = applyInvestigationCommand(record, actor, previewEngineers, command, at);
      return 'record' in next && next.record !== record ? { ...current, [alertId]: next.record } : current;
    });
  }

  useEffect(() => {
    function updateHash() {
      setHash(window.location.hash);
    }

    window.addEventListener('hashchange', updateHash);
    return () => window.removeEventListener('hashchange', updateHash);
  }, []);

  useEffect(() => {
    if (!engine) return;
    try { sessionStorage.setItem(enginePreference, engine.id); }
    catch { /* Selection remains available in memory. */ }
  }, [engine?.id]);

  const adaptiveContext = routeAlert?.alert.id ?? evidence?.id ?? historyAlert?.alert.id ?? engineDetails?.id ?? assistantEngine?.id ?? alertEngine?.id;
  useEffect(() => {
    if (visit(activePage, adaptiveContext) === 'changed' && evidence) observe('sensor-evidence', evidence.id);
  }, [activePage, adaptiveContext, evidence, observe, visit]);

  useLayoutEffect(() => {
    const browserRestoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const remember = () => {
      if (scrollEntry.current) scrollPositions.current.set(scrollEntry.current, window.scrollY);
    };
    window.addEventListener('scroll', remember, { passive: true });
    return () => {
      history.scrollRestoration = browserRestoration;
      window.removeEventListener('scroll', remember);
    };
  }, []);

  useLayoutEffect(() => {
    if (fleetContext && engines.some(item => item.id === fleetContext.id)) setEngineId(fleetContext.id);
    const nextAlert = routeAlert ?? historyAlert;
    if (nextAlert) setCurrentAlertId(nextAlert.alert.id);
    if (hash === previousHash.current) return;
    const precedingHash = previousHash.current;
    previousHash.current = hash;
    const previousY = scrollEntry.current ? scrollPositions.current.get(scrollEntry.current) ?? 0 : 0;
    const savedEntry = history.state?.latentScrollEntry;
    const entry = typeof savedEntry === 'string' ? savedEntry : crypto.randomUUID();
    if (entry !== savedEntry) history.replaceState({ ...history.state, latentScrollEntry: entry }, '');
    scrollEntry.current = entry;
    const restoredY = scrollPositions.current.get(entry);
    setNotificationsOpen(false);
    if (hash === '#alerts') {
      document.getElementById('alerts')?.focus();
    } else {
      const keepScroll = onEngineDetails && precedingHash?.startsWith(engineDetailsPrefix)
        && document.activeElement?.id === 'analytics-engine';
      const y = restoredY ?? (keepScroll ? previousY : 0);
      window.scrollTo({ top: y, behavior: 'instant' });
      scrollPositions.current.set(entry, window.scrollY);
      if (!keepScroll) {
        pageHeading.current?.focus({ preventScroll: true });
      }
    }
  }, [hash, fleetContext, routeAlert, historyAlert, onEngineDetails, engines]);

  useEffect(() => {
    if (!notificationsOpen) return;

    function handlePointer(event: PointerEvent) {
      if (event.target instanceof Node && !notificationArea.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
    }

    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
        bell.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [notificationsOpen]);

  function showAlert(item: AlertEngine) {
    const destination = alertDetailsLink(item);
    setNotificationsOpen(false);
    if (window.location.hash === destination) {
      pageHeading.current?.focus();
    } else {
      window.location.hash = destination;
    }
  }

  return (
    <div data-workspace-mode={identity ? 'operational' : 'demonstration'} className={`layout ${onDashboard ? 'phase4-layout fleet-ops-layout' : 'engine-details-layout'} ${onEvidence ? 'historical-layout' : ''} ${onHistory || onAssistant ? 'alert-history-layout' : ''} ${onProfile ? 'profile-layout' : ''}`}>
      <a className="skip-content" href={`#${activePage}`} onClick={event => {
        event.preventDefault();
        pageHeading.current?.focus();
      }}>Skip to content</a>
      <aside className="sidebar" id="workspace-navigation">
        <a className="workbench-brand" href="#dashboard">
          <span className="brand-mark"><Radar size={25} aria-hidden="true" /></span>
          <span><strong>LATENT</strong><small>Engine diagnostics</small></span>
        </a>
        <nav className="navigation" aria-label="Main navigation">
          <a className="nav-item" href="#dashboard" aria-current={onDashboard ? 'page' : undefined}><LayoutDashboard size={17} aria-hidden="true" /> Dashboard</a>
          <a className="nav-item" href={selectedEngine ? engineDetailsLink(selectedEngine) : engineDetailsPrefix} aria-current={onEngineDetails ? 'page' : undefined}><Activity size={17} aria-hidden="true" /> Engine Details</a>
          <a className="nav-item alert-nav-item" href={(onHistory || onEvidence) && historyContext ? alertDetailsLink(historyContext) : selectedEngine ? alertNavigationLink(selectedEngine) : '#alert-details'} aria-current={onAlertDetails ? 'page' : undefined}><TriangleAlert size={17} aria-hidden="true" /> Alert Details</a>
          <a className="nav-item" href={historyLink(historyContext)} aria-current={onEvidence || onHistory ? 'page' : undefined}><History size={17} aria-hidden="true" /> Alert History</a>
          <a className="nav-item" href={selectedEngine ? assistantLink(selectedEngine) : assistantPrefix} aria-current={onAssistant ? 'page' : undefined}><ClipboardList size={17} aria-hidden="true" /> Decision Assistant</a>
        </nav>
        {simulation && <p className="workspace-simulation-mode">Simulation Mode</p>}
        <div className="workspace-actions workspace-account">
          <a className="workspace-profile-card" href={profileRoute} aria-label="My Profile" aria-current={onProfile ? 'page' : undefined}>
            <span className="workspace-avatar" aria-hidden="true">{persona ? <img className="simulation-persona-image" src={persona.photoUrl} alt="" /> : <UserRound size={16} />}</span>
            <span className="workspace-profile-copy"><strong>{displayName ?? 'Demo profile'}</strong><small>{identity ? (identity.role === 'supervisor' ? 'Supervisor' : 'Engineer') : 'Simulation'}</small></span>
            <ChevronRight size={15} aria-hidden="true" />
          </a>
          <AdaptiveTools placement="sidebar" researchContext={identity ? profileContext(identity) : undefined}
            onSignOut={() => signOutDialog.current?.showModal()} signingOut={signingOut} monitoringHref={monitoringAllowed ? '#ux-monitoring' : undefined} />
        </div>
      </aside>
      <dialog ref={signOutDialog} className="workspace-signout-dialog" aria-labelledby="sign-out-title">
          <h2 id="sign-out-title">Sign out of LATENT?</h2>
          <div>
            <button className="quiet-button" type="button" autoFocus onClick={() => signOutDialog.current?.close()}>Cancel</button>
            <button className="action-button" type="button" onClick={() => { signOutDialog.current?.close(); onSignOut(); }}>Sign Out</button>
          </div>
      </dialog>

      <main className={`dashboard ${onDashboard ? '' : 'investigation-page engine-details-page'} ${alertOverlay ? 'alert-details-page' : ''} ${investigationAlert ? 'alert-investigation-page' : ''} ${onEvidence ? 'alert-evidence-page' : ''} ${onHistory ? 'alert-history-page' : ''} ${onAssistant ? 'assistant-page' : ''}`} id={activePage}>
        <header className="dashboard-header">
          {onMonitoring ? <p className="profile-breadcrumb">Workspace / Settings / UX Monitoring</p> : onProfile ? <p className="profile-breadcrumb">Workspace / {profile?.kind === 'colleague' ? 'Team Profile' : 'My Profile'}</p>
          : onHistory ? <div className="archive-breadcrumb">Workspace / Alert History{historySimilar && ' / Similar Cases'}</div>
          : investigationAlert ? <div className="investigation-breadcrumb">
            <span>Workspace / Alert Details</span><span>{investigationAlert.alert.id}</span>
          </div> : activePage !== 'dashboard' && !onEngineDetails && <p className="workspace-context">
            <span>{selectedEngine?.aircraft && `${selectedEngine.aircraft} / `}{selectedEngine?.id ?? 'No engine selected'}</span>
            <span className={onAssistant ? 'da-header-benchmark' : undefined}>{relatedUnit ? `FD001 test · Unit ${relatedUnit}` : 'FD001 mapping unavailable'}</span>
            {onAssistant && <span className="da-header-alert">{selectedAlert?.alert.id ?? 'No active alert'}</span>}
          </p>}
          {!investigationAlert && !onHistory && <h1 tabIndex={-1} ref={pageHeading}>{pageTitle}</h1>}
          {pageSummary && !investigationAlert && <p>{pageSummary}</p>}
          {onEngineDetails && <EngineSelector engine={engineDetails} engines={engines} />}
          {onDashboard && <div className="fo-header-status" data-provenance={identity ? data?.provenance.kind : undefined}>
            <span className="fo-simulation-state">{simulation ? 'Simulation Mode' : data ? 'Operational records' : 'Records unavailable'}</span>
            {engines.length > 0 && <span>Fleet <strong>{engines.length} engines</strong></span>}
            {data?.provenance.snapshotAt && <time dateTime={data.provenance.snapshotAt}>
              Snapshot {dashboardSnapshot.format(new Date(data.provenance.snapshotAt))} UTC
            </time>}
          </div>}
          <div className="notification-area" ref={notificationArea}>
            <button
              className="bell-button"
              type="button"
              disabled={Boolean(identity && !data)}
              ref={bell}
              aria-label={bellLabel}
              aria-expanded={notificationsOpen}
              aria-controls="notifications"
              onClick={() => {
                if (!notificationsOpen && data?.provenance.kind === 'operational') void notificationInbox.refresh();
                setNotificationsOpen(open => !open);
                observe('notifications-toggle');
              }}
            >
              <Bell size={18} strokeWidth={2.2} />
              {bellCount !== undefined && <span className="notification-count" aria-hidden="true">{bellCount > 99 ? '99+' : bellCount}</span>}
            </button>
            <section id="notifications" className="notification-panel alert-notification-panel" data-investigation-inbox={persistentInbox || undefined} aria-labelledby="notification-title" hidden={!notificationsOpen}>
              <div className="notification-heading">
                <h2 id="notification-title" ref={notificationHeading} tabIndex={-1} aria-live="polite">{persistentInbox ? unread === undefined ? 'Notifications' : `Notifications · ${unread} unread`
                  : `Notifications · ${activeAlerts.length} active alerts`}</h2>
                <button className="close-button" type="button" aria-label="Close notifications" onClick={() => {
                  setNotificationsOpen(false);
                  bell.current?.focus();
                }}><X size={15} /></button>
              </div>
              {persistentInbox ? notificationInbox.state.phase === 'available'
                ? <InvestigationNotificationList feed={notificationInbox.state.feed} marking={notificationInbox.marking}
                  error={notificationInbox.error} onMarkRead={id => {
                    notificationHeading.current?.focus({ preventScroll: true });
                    void notificationInbox.markRead(id);
                  }}
                  onOpen={alertId => {
                    setNotificationsOpen(false);
                    workspace.refresh();
                    window.location.hash = alertDetailsPrefix + alertId;
                  }} />
                : notificationInbox.state.phase === 'loading' ? <p className="notification-empty" role="status">Loading notifications…</p>
                : <div className="notification-empty" role="status">
                  <p>Notifications are unavailable.</p>
                  <button className="quiet-button" type="button" onClick={() => { void notificationInbox.refresh(); }}>Retry notifications</button>
                </div> : <>
              {activeAlerts.length === 0 && <p className="notification-empty">No active alerts.</p>}
              {activeAlerts.map(item => (
                <button className={`notification-item severity-${item.severity}`} key={item.alert.id} type="button"
                  onClick={() => showAlert(item)}>
                  <span className="severity-dot" aria-hidden="true" />
                  <span><strong>{item.aircraft && `${item.aircraft} / `}{item.id}</strong><small>{item.title}</small></span>
                  <span className="alert-notification-risk">{item.severity === 'high' ? 'High Risk' : item.risk}</span>
                </button>
              ))}
              </>}
            </section>
          </div>
        </header>

        {signOutError && <p className="workspace-error" role="alert">{signOutError}</p>}
        <div id="ux-tools-dock" />
        <AdaptiveNotice page={activePage} kinds={['navigation', 'notifications-toggle']}
          action={notice?.kind === 'navigation' && historyContext && (onHistory || onEvidence)
            ? { label: 'Return to related alert', href: alertDetailsLink(historyContext) }
            : undefined}
          onDismiss={() => pageHeading.current?.focus({ preventScroll: true })} />

        <div className="workspace-view">
          {lifecycleResult?.hash === hash && <p className="lifecycle-result" role="status">{lifecycleResult.message}</p>}
          {onMonitoring ? (identity && monitoringAllowed ? <UxMonitoringPage key={profileContext(identity)} context={profileContext(identity)} /> : <section className="engine-panel"><p role="status">{identity?.role === 'supervisor' && !data ? 'Loading authorized workspace…' : 'UX Monitoring requires a simulation supervisor account.'}</p>{identity?.role === 'supervisor' && !data && <button type="button" className="quiet-button" onClick={workspace.retry}>Retry workspace</button>}</section>)
          : identity && !data && !onProfile ? <WorkspaceDataStatus state={workspace.state} retry={workspace.retry} />
          : onAlertDetails ? (noAlertContext && selectedEngine && !identity ? (
            <AlertDirectory engine={selectedEngine} />
          ) : (
            <AlertDetails
              key={hash}
              item={detailAlert}
              record={detailAlert && investigations[detailAlert.alert.id] || unassignedInvestigation}
              headingRef={pageHeading}
              onCommand={updateInvestigation}
              identity={identity}
              onLifecycleSaved={(message, returnToDashboard) => {
                setLifecycleResult({ hash: returnToDashboard ? '#dashboard' : hash, message });
                if (returnToDashboard) window.location.hash = '#dashboard';
                void notificationInbox.refresh();
              }}
              refreshWorkspace={workspace.refresh}
            />
          )) : onEvidence ? <HistoricalEvidence key={hash} record={evidence} currentAlert={currentAlert ?? defaultActiveAlert} />
            : onHistory ? <AlertHistory key={historyContext?.alert.id} currentAlert={historyContext} similar={historySimilar} connectedRecords={connectedArchive} hiddenEngine={data?.simulation ? legacySimulationEngine : undefined} operationalStaff={data?.provenance.kind === 'operational' ? identity : undefined}
              investigations={investigations} routeHash={hash} headingRef={pageHeading} />
            : onAssistant ? <DecisionAssistant key={hash} engine={assistantEngine} engineerName={displayName} />
            : profile ? <EngineerProfile key={hash} view={profile} investigations={investigations} context={historyContext}
              settings={profileSettings} operational={Boolean(identity)} work={profileWork} supervisorWork={supervisorWork} dataStatus={identity && !data ? <WorkspaceDataStatus state={workspace.state} retry={workspace.retry} /> : undefined} saveAuthenticated={saveProfile} updateSettings={changes => {
                if (canEditProfile(profile)) setProfileSettings(current => ({ ...current, ...changes }));
              }} />
            : onEngineDetails ? <EngineDetails engine={engineDetails} requestedSensor={requestedSensor} onViewAlert={showAlert} />
            : engine ? <FleetOperations engine={engine} engines={engines} activeAlerts={activeAlerts} caseAlerts={caseAlerts} investigations={investigations} source={data?.simulation ? 'synthetic_training' : data?.provenance.kind} onSelectEngine={item => setEngineId(item.id)} />
            : <section className="engine-panel"><h2>No monitored engines</h2><p>The authorized dataset has no engine records.</p></section>}
        </div>
      </main>
    </div>
  );
}

function WorkspaceDataStatus({ state, retry }: { state: ReturnType<typeof useWorkspaceData>['state']; retry: () => void }) {
  const message = state.phase === 'loading' ? 'Loading authorized records…'
    : state.phase === 'unauthorized' ? 'You do not have access to this dataset.' : 'Workspace records are unavailable.';
  return <section className="engine-panel" data-workspace-state={state.phase}>
    <p role="status">{message}</p>
    {state.phase === 'unavailable' && <button className="quiet-button" type="button" onClick={retry}>Retry records</button>}
  </section>;
}

export default function App() {
  const [session, setSession] = useState<SessionInfo | null>();
  const [attempt, setAttempt] = useState(0);
  const [verificationError, setVerificationError] = useState(false);
  const [sessionMessage, setSessionMessage] = useState('');
  const [workspaceVisit, setWorkspaceVisit] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const revision = useRef(0);
  const profileRequest = useRef<AbortController>(null);
  const sessionChanges = useRef<BroadcastChannel>(null);
  const signOutPending = useRef(false);
  const expiresAt = session?.expiresAt;
  const operational = session?.mode === 'operational';
  const identity = operational ? session.identity : undefined;
  const profile = identity?.status === 'authorized' ? identity.profile : undefined;
  const scope = profile ? profileContext(profile) : identity?.status ?? 'demo';

  const resetIdentity = useCallback(() => {
    revision.current++;
    profileRequest.current?.abort();
    profileRequest.current = null;
    setWorkspaceVisit(count => count + 1);
    try { sessionStorage.removeItem(enginePreference); }
    catch { /* Browser storage is optional. */ }
  }, []);

  const showSignIn = useCallback((message: string) => {
    resetIdentity();
    setSessionMessage(message);
    setSession(null);
  }, [resetIdentity]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('latent-workspace-session');
    sessionChanges.current = channel;
    channel.onmessage = event => {
      if (event.data !== 'session-changed') return;
      resetIdentity();
      setVerificationError(false);
      setSignOutError('');
      setSession(undefined);
      setAttempt(value => value + 1);
    };
    return () => {
      channel.close();
      sessionChanges.current = null;
    };
  }, [resetIdentity]);

  useEffect(() => {
    const controller = new AbortController();
    const startedAt = revision.current;
    void getSession(controller.signal).then(value => {
      if (!controller.signal.aborted && startedAt === revision.current) setSession(value);
    }).catch(() => {
      if (!controller.signal.aborted && startedAt === revision.current) setVerificationError(true);
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!expiresAt) return;
    const currentExpiry = expiresAt;
    const expire = () => showSignIn('Your session ended. Only saved Friction Log snapshots carry over when you sign in again.');
    const timer = window.setTimeout(expire, Math.max(0, Date.parse(expiresAt) - Date.now()));
    const controller = new AbortController();
    let checking = false;
    async function recheck() {
      if (checking || profileRequest.current || signOutPending.current || document.visibilityState !== 'visible') return;
      checking = true;
      const startedAt = revision.current;
      try {
        const next = await getSession(controller.signal);
        if (controller.signal.aborted || startedAt !== revision.current) return;
        if (!next) expire();
        else if (operational && next.mode !== 'operational') expire();
        else if (next.mode === 'operational') setSession(next);
      } catch {
        if (operational && !controller.signal.aborted && startedAt === revision.current) {
          setSession({ expiresAt: currentExpiry, mode: 'operational', identity: { status: 'unavailable' } });
        }
      } finally {
        checking = false;
      }
    }
    window.addEventListener(sessionRequiredEvent, expire);
    window.addEventListener('pageshow', recheck);
    window.addEventListener(recheckIdentityEvent, recheck);
    document.addEventListener('visibilitychange', recheck);
    const poll = operational ? window.setInterval(recheck, 30_000) : undefined;
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(poll);
      controller.abort();
      window.removeEventListener(sessionRequiredEvent, expire);
      window.removeEventListener('pageshow', recheck);
      window.removeEventListener(recheckIdentityEvent, recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [expiresAt, operational, scope, showSignIn]);

  async function saveProfile(changes: ProfileUpdate) {
    if (!profile || profileRequest.current || signOutPending.current) throw new SessionRequestError('identity_unavailable');
    const controller = new AbortController();
    profileRequest.current = controller;
    const startedAt = ++revision.current;
    let recheck = false;
    try {
      const next = await saveOperationalProfile(changes, scope, controller.signal);
      if (startedAt !== revision.current || profileContext(next.profile) !== scope) {
        throw new SessionRequestError('identity_changed');
      }
      setSession(current => current?.mode === 'operational' && current.identity.status === 'authorized' && profileContext(current.identity.profile) === scope
        ? { ...current, identity: next } : current);
    } catch (error) {
      if (error instanceof SessionRequestError && ['identity_changed', 'identity_unavailable', 'access_denied'].includes(error.code)) {
        recheck = true;
      }
      throw error;
    } finally {
      if (profileRequest.current === controller) {
        profileRequest.current = null;
        if (recheck) window.dispatchEvent(new Event(recheckIdentityEvent));
      }
    }
  }

  async function endSession() {
    if (signOutPending.current) return;
    signOutPending.current = true;
    revision.current++;
    profileRequest.current?.abort();
    profileRequest.current = null;
    setSigningOut(true);
    setSignOutError('');
    try {
      const confirmed = await signOut();
      window.history.replaceState(null, '', '#login');
      showSignIn(confirmed ? 'You signed out.' : 'Browser sign-out completed. The server did not confirm session revocation.');
      sessionChanges.current?.postMessage('session-changed');
    } catch {
      setSignOutError('Could not sign out. Check the connection and try again.');
    } finally {
      signOutPending.current = false;
      setSigningOut(false);
    }
  }

  if (session === undefined) return (
    <main className="session-verification">
      <p role="status">{verificationError ? 'Could not verify the session.' : 'Opening LATENT…'}</p>
      {verificationError && <button className="quiet-button" type="button" onClick={() => {
        setVerificationError(false);
        setAttempt(value => value + 1);
      }}>Try again</button>}
    </main>
  );

  if (identity && identity.status !== 'authorized') return (
    <main className="session-verification identity-verification" aria-labelledby="identity-gate-heading">
      <h1 id="identity-gate-heading">Professional identity unavailable</h1>
      <p role="status">{identityMessages[identity.status]}</p>
      <div className="identity-verification-actions">
        <button className="quiet-button" type="button" onClick={() => window.dispatchEvent(new Event(recheckIdentityEvent))} disabled={signingOut}>Check access</button>
        <button className="quiet-button" type="button" onClick={() => void endSession()} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign Out'}</button>
      </div>
      {signOutError && <p role="alert">{signOutError}</p>}
    </main>
  );

  return (
    <AdaptiveProvider key={`${workspaceVisit}:${scope}`}>
      {session ? <Workspace onSignOut={() => void endSession()} signingOut={signingOut} signOutError={signOutError}
        identity={profile} saveProfile={profile && profile.role !== 'reviewer' ? saveProfile : undefined} />
        : <Login focusHeading={workspaceVisit > 0} sessionMessage={sessionMessage} onSignIn={value => {
          if (!window.location.hash || window.location.hash === '#login') window.history.replaceState(null, '', '#dashboard');
          setSessionMessage('');
          resetIdentity();
          setSession(value);
          sessionChanges.current?.postMessage('session-changed');
        }} />}
    </AdaptiveProvider>
  );
}
