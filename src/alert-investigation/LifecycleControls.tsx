import { Check, ChevronRight, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { profileContext, profileContextHeader, type OperationalProfile } from '../../shared/identity-contract';
import { qualificationLabels } from '../../shared/engineer-recommendations';
import { simulationPersona } from '../engineer-profile/simulationPersona';
import { isLifecycleTestCase, lifecycleFindings, lifecyclePath, readLifecycleView,
  type LifecycleAction, type LifecycleCommand, type LifecycleView } from '../../shared/investigation-lifecycle';
import type { WorkspaceCase } from '../../shared/operational-contract';
import { checkSessionResponse } from '../sessionClient';
import { displayDate, findingLabels, verificationLabels } from '../workspaceData';
import InvestigationTeamActions, { InvestigationActionMenu } from './InvestigationTeamActions';

const labels = {
  assign: 'Assign lead', transfer_lead: 'Transfer lead', add_collaborator: 'Add collaborator',
  remove_collaborator: 'Remove collaborator', record_inspection: 'Record inspection', close: 'Close investigation', reopen: 'Reopen investigation',
} as const satisfies Record<LifecycleAction, string>;
const success = {
  assign: 'Lead assigned.', transfer_lead: 'Lead transferred.', add_collaborator: 'Collaborator added.',
  remove_collaborator: 'Collaborator removed.', record_inspection: 'Inspection recorded.',
  close: 'Investigation closed and completion recorded.', reopen: 'Investigation reopened and previous records retained.',
} satisfies Record<LifecycleAction, string>;

class LifecycleError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function requestLifecycle(path: string, options: RequestInit = {}) {
  const deadline = AbortSignal.timeout(16_000);
  const response = await fetch(path, { credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
    redirect: 'error', ...options, signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline });
  const result = await response.json();
  if (!response.ok) {
    checkSessionResponse(response, result?.code);
    throw new LifecycleError(response.status === 404 ? 'not_found' : result?.code);
  }
  return result;
}

export default function LifecycleControls({ item, caseHref, identity, onSaved, onRefresh }: {
  item: WorkspaceCase; caseHref: string; identity: OperationalProfile; onSaved: (message: string, returnToDashboard?: boolean) => void; onRefresh: () => void;
}) {
  const [view, setView] = useState<LifecycleView>();
  const [phase, setPhase] = useState<'loading' | 'ready' | 'read-only' | 'unavailable'>('loading');
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const context = profileContext(identity);
  useEffect(() => {
    const controller = new AbortController();
    requestLifecycle(lifecyclePath + '?' + new URLSearchParams({ alert: item.id }), {
      signal: controller.signal, headers: { [profileContextHeader]: context },
    })
      .then(result => {
        if (controller.signal.aborted) return;
        const value = readLifecycleView(result);
        setView(value);
        setPhase(value ? 'ready' : 'unavailable');
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setView(undefined);
        setOpen(false);
        setPhase(error instanceof LifecycleError && error.code === 'not_found' ? 'read-only' : 'unavailable');
      });
    return () => controller.abort();
  }, [context, item.id, reload]);

  function refresh() {
    setPhase('loading');
    setReload(value => value + 1);
    onRefresh();
  }

  const canOpen = phase === 'ready' && view && (view.actions.length > 0 || view.inspections.length > 0);
  const action = canOpen
    ? <button className="investigation-team-link investigation-team-primary lifecycle-trigger" type="button" ref={trigger}
        aria-haspopup="dialog" onClick={() => setOpen(true)}>{view.actions.length ? 'Manage investigation' : 'View inspection records'}</button>
    : phase === 'unavailable'
      ? <button className="investigation-team-primary" type="button" onClick={refresh}>Retry controls</button>
      : undefined;
  return <>
    {view?.inspections.length ? <p className="lifecycle-latest">
      <strong>Latest inspection</strong><br />
      {findingLabels[view.inspections[0].finding]} · {verificationLabels[view.inspections[0].verification]}
    </p> : null}
    <InvestigationTeamActions caseHref={caseHref} primary={action} />
    {(phase === 'read-only' || (phase === 'ready' && !canOpen)) && <p className="investigation-fixture-note">Read-only investigation</p>}
    {phase === 'unavailable' && <p className="investigation-fixture-note" role="status">Investigation controls are unavailable.</p>}
    {phase === 'loading' && !open && <p className="investigation-fixture-note" role="status">Checking investigation access…</p>}
    {open && view && <ManagementDialog item={item} view={view} loading={phase === 'loading'} identity={identity} refresh={refresh}
      onClose={() => { setOpen(false); trigger.current?.focus(); }}
      onSaved={(message, returnToDashboard) => { setOpen(false); trigger.current?.focus(); refresh(); onSaved(message, returnToDashboard); }} />}
  </>;
}

function ManagementDialog({ item, view, loading, identity, refresh, onClose, onSaved }: {
  item: WorkspaceCase; view: LifecycleView; loading: boolean; identity: OperationalProfile;
  refresh: () => void; onClose: () => void; onSaved: (message: string, returnToDashboard?: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const staffPicker = useRef<HTMLSelectElement>(null);
  const pending = useRef(false);
  const receipt = useRef<{ payload: string; id: string }>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [selected, select] = useState<LifecycleAction>();
  const [person, setPerson] = useState('');
  const [availabilityConfirmed, setAvailabilityConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [conflictRevision, setConflictRevision] = useState<number>();
  const [finding, setFinding] = useState<(typeof lifecycleFindings)[number]>('unsure');
  const [verified, setVerified] = useState(false);
  const testCase = isLifecycleTestCase(item.id);
  const couldClose = view.actions.includes('close');
  const blockedClose = view.actions.includes('record_inspection') && !couldClose;
  const action = selected && (view.actions.includes(selected) || (selected === 'close' && blockedClose)) ? selected : view.actions[0];
  const needsEvidence = finding === 'confirmed_fault' || finding === 'false_alarm';
  const inspection = action === 'record_inspection';
  const needsPerson = action === 'assign' || action === 'transfer_lead' || action === 'add_collaborator' || action === 'remove_collaborator';
  const personLabel = action === 'remove_collaborator' ? 'Collaborator to remove'
    : action === 'add_collaborator' ? 'Engineer to add' : 'New lead';
  const teamIds = new Set(item.team.map(member => member.staffId));
  const activeName = (staffId: string, name: string) => item.status === 'closed'
    ? name : simulationPersona(identity.datasetKey, staffId)?.name ?? name;
  const people = (action === 'remove_collaborator' ? item.team.filter(member => member.role === 'collaborator')
    .map(member => ({ staffId: member.staffId, name: member.displayName, availability: undefined })) :
    view.candidates.filter(candidate => action !== 'add_collaborator' || !teamIds.has(candidate.staffId)))
    .map(candidate => ({ ...candidate, name: activeName(candidate.staffId, candidate.name) }));

  const unavailable = people.find(entry => entry.staffId === person)?.availability === 'unavailable';
  const needsOverride = unavailable && action === 'assign';

  useLayoutEffect(() => {
    const modal = dialog.current;
    const workspace = modal?.closest('main');
    if (!modal || !workspace) return;
    const align = () => {
      const rect = workspace.getBoundingClientRect();
      modal.style.setProperty('--investigation-workspace-offset', (rect.left + rect.right - document.documentElement.clientWidth) + 'px');
      modal.style.setProperty('--investigation-workspace-width', rect.width + 'px');
    };
    align();
    modal.showModal();
    title.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(align);
    observer.observe(workspace);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (error) feedback.current?.focus(); }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || loading || !action || !view.actions.includes(action) || conflictRevision === view.revision) return;
    if (needsOverride && !availabilityConfirmed) return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? '').trim();
    let command: LifecycleCommand;
    if (action === 'record_inspection') {
      const evidenceReference = field('evidenceReference');
      if ((needsEvidence || verified) && !evidenceReference) {
        setError('Enter the reference for the supporting inspection evidence.');
        return;
      }
      command = { kind: action, finding, verification: needsEvidence || verified ? 'verified' : 'not_verified',
        ...(evidenceReference && { evidenceReference }),
        ...(finding === 'confirmed_fault' && field('rootCause') && { rootCause: field('rootCause') }),
        ...(field('maintenanceAction') && { maintenanceAction: field('maintenanceAction') }) };
    } else if (action === 'close' || action === 'reopen') {
      command = { kind: action };
    } else {
      const targetStaffId = field('targetStaffId');
      if (!targetStaffId) return;
      command = { kind: action, targetStaffId };
    }
    const payload = { alertId: item.id, revision: view.revision, command };
    const fingerprint = JSON.stringify(payload);
    if (receipt.current?.payload !== fingerprint) receipt.current = { payload: fingerprint, id: crypto.randomUUID() };
    pending.current = true;
    setSubmitting(true);
    setError('');
    try {
      await requestLifecycle(lifecyclePath, { method: 'POST',
        headers: { 'content-type': 'application/json', [profileContextHeader]: profileContext(identity) },
        body: JSON.stringify({ ...payload, operationId: receipt.current.id }) });
      const lostMembership = action === 'transfer_lead' && item.team.some(member => member.role === 'lead' && member.staffId === identity.staffId);
      onSaved(action === 'transfer_lead'
        ? lostMembership ? 'Lead transferred. Your former-lead access has ended.' : 'Lead transferred. The former lead’s membership and case access have ended.'
        : success[action], lostMembership);
    } catch (failure) {
      const code = failure instanceof LifecycleError ? failure.code : '';
      if (code === 'conflict' || code === 'identity_changed') {
        setConflictRevision(view.revision);
        setError('The case or signed-in account changed. Refresh and review the current record before submitting.');
      } else if (code === 'ineligible') {
        setError('This staff member is no longer eligible for the case. Refresh the available staff.');
      } else if (code === 'forbidden' || code === 'not_found') {
        setConflictRevision(view.revision);
        setError('This action is no longer available to your account. Refresh the investigation.');
      } else if (code === 'invalid_inspection' || code === 'invalid_request') {
        setError('Check the finding, verification and evidence reference, then try again.');
      } else {
        setError('LATENT could not confirm the change. Retry with the same details to check safely.');
      }
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  return <dialog ref={dialog} className="investigation-management lifecycle-management" data-read-only={view.actions.length === 0 || undefined}
    aria-labelledby="lifecycle-title" onClose={onClose} onCancel={event => { if (pending.current) event.preventDefault(); }}>
    <header className="investigation-management-header">
      <div><p>{item.id} · {item.engineId}</p><h2 id="lifecycle-title" ref={title} tabIndex={-1}>{view.actions.length ? 'Manage investigation' : 'Inspection records'}</h2></div>
      <div className="investigation-dialog-actions">
        {view.actions.length > 0 && <InvestigationActionMenu label="More management actions">
          <button type="button" className="investigation-team-link" disabled={loading || submitting}
            onClick={() => { setError(''); refresh(); }}>Refresh case</button>
        </InvestigationActionMenu>}
        <button className="quiet-button" type="button" aria-label="Close investigation dialog" disabled={submitting}
          onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
      </div>
    </header>
    {testCase && <p className="investigation-fixture-note">Synthetic lifecycle test case. Changes are test records.</p>}
    <div className="investigation-management-grid">
      <div className="lifecycle-context">
        <section className="investigation-roster" aria-labelledby="lifecycle-roster-title">
          <header><h3 id="lifecycle-roster-title">Current team</h3><span className="investigation-team-status" data-case-status={item.status}>
            {item.status === 'in_progress' ? 'In progress' : item.status === 'closed' ? 'Closed' : 'Open'}
          </span></header>
          {item.team.length ? <ul>{item.team.map(member => <li key={member.staffId}>
            <strong>{activeName(member.staffId, member.displayName)}</strong><span>{member.role === 'lead' ? 'Lead engineer' : 'Collaborator'}</span>
          </li>)}</ul> : <p>No lead or collaborators assigned.</p>}
        </section>
        {view.inspections.length > 0 && <section className="investigation-management-team lifecycle-records" aria-labelledby="lifecycle-records-title">
          <h3 id="lifecycle-records-title">Recorded inspections</h3>
          {view.inspections.map(entry => <details key={entry.number}>
            <summary>{findingLabels[entry.finding]} · {displayDate(entry.recordedAt)}</summary>
            <p>{entry.recordedBy} · {verificationLabels[entry.verification]}</p>
            {entry.evidenceReference && <p>Evidence reference · {entry.evidenceReference}</p>}
            {entry.rootCause && <p>Root cause · {entry.rootCause}</p>}
            {entry.maintenanceAction && <p>Maintenance action · {entry.maintenanceAction}</p>}
          </details>)}
        </section>}
      </div>
      {view.actions.length > 0 && <form onSubmit={submit} aria-label="Investigation actions">
      <fieldset disabled={loading || submitting}>
        <label>Action
          <select id="lifecycle-action" value={action} onChange={event => {
            select(event.target.value as LifecycleAction);
            setPerson('');
            setAvailabilityConfirmed(false);
            setFinding('unsure');
            setVerified(false);
            setError('');
          }}>
            {[
              { label: 'Team', options: ['assign', 'transfer_lead', 'add_collaborator', 'remove_collaborator'] as const },
              { label: 'Inspection and status', options: ['record_inspection', 'close', 'reopen'] as const },
            ].map(group => {
              const permitted = group.options.filter(option => view.actions.includes(option) || option === 'close' && blockedClose);
              return permitted.length > 0 && <optgroup key={group.label} label={group.label}>
                {permitted.map(option => <option key={option} value={option}>{labels[option]}</option>)}
              </optgroup>;
            })}
          </select>
        </label>
        {action === 'assign' && !testCase && identity.role === 'supervisor' && view.recommendations !== undefined &&
          <section className="investigation-management-team lifecycle-recommendations" aria-labelledby="lifecycle-recommendations-title">
            <h3 id="lifecycle-recommendations-title">Recommended engineers</h3>
            {view.recommendations === null ? <p>Recommendations unavailable. You can still choose eligible staff.</p>
              : view.recommendations.length === 0 ? <p>No recommendations from the current records.</p>
              : <ul>{view.recommendations.map((option, index) => {
                const candidate = people.find(entry => entry.staffId === option.staffId);
                if (!candidate) return null;
                const availability = option.availability === 'available' ? 'Available'
                  : option.availability === 'busy' ? 'Busy' : 'Availability not recorded';
                const detailsId = `lifecycle-candidate-reasons-${index}`;
                const chosen = person === candidate.staffId;
                return <li key={option.staffId}>
                  <button className="lifecycle-candidate" type="button" aria-label={`Select ${candidate.name}`}
                    aria-describedby={detailsId} aria-pressed={chosen} onClick={() => {
                      setPerson(candidate.staffId);
                      setAvailabilityConfirmed(false);
                      staffPicker.current?.focus();
                    }}>
                  <span>
                    <strong>{candidate.name}</strong>
                    <span id={detailsId}>
                      <small>Verified {qualificationLabels[option.qualification].toLowerCase()} qualification · {availability}</small>
                      <small>{option.relevantCompletions} recorded related {option.relevantCompletions === 1 ? 'completion' : 'completions'} · {option.activeCases} recorded active {option.activeCases === 1 ? 'case' : 'cases'}</small>
                    </span>
                  </span>
                  {chosen ? <Check size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                  </button>
                </li>;
              })}</ul>}
          </section>}
        {action === 'assign' && identity.role === 'supervisor' && view.simulationRecommendations !== undefined &&
          <section className="investigation-management-team lifecycle-recommendations" aria-labelledby="lifecycle-simulation-recommendations">
            <h3 id="lifecycle-simulation-recommendations">Simulation recommendations</h3>
            <p>Matches the case specialty and current availability. Related simulation completions and workload inform the order. The supervisor chooses the assignee.</p>
            {view.simulationRecommendations.length === 0 && <p>No matching enrolled engineer has a recorded simulation specialty.</p>}
            {view.simulationRecommendations.map(option => {
              const candidate = people.find(entry => entry.staffId === option.staffId);
              if (!candidate) return null;
              return <button key={candidate.staffId} className="lifecycle-candidate" type="button"
                aria-pressed={candidate.staffId === person} onClick={() => {
                  setPerson(candidate.staffId);
                  setAvailabilityConfirmed(false);
                  staffPicker.current?.focus();
                }}>
                <span><strong>{candidate.name}</strong>
                  <small>Simulated {option.specialty} specialty · {candidate.availability ?? 'Availability not recorded'}</small>
                  <small>{option.relevantCompletions} related completed simulation {option.relevantCompletions === 1 ? 'case' : 'cases'} · {option.activeCases} active simulation {option.activeCases === 1 ? 'case' : 'cases'}</small>
                </span>
              </button>;
            })}
          </section>}
        {needsPerson && <label>{personLabel}
          <select key={action} name="targetStaffId" ref={staffPicker} required
            value={people.some(entry => entry.staffId === person) ? person : ''} onChange={event => { setPerson(event.target.value); setAvailabilityConfirmed(false); }}>
            <option value="">{people.length ? 'Choose staff member' : 'No eligible staff available'}</option>
            {people.map(person => <option key={person.staffId} value={person.staffId}>{person.name}{action !== 'remove_collaborator' && ` · ${person.availability ?? 'Availability not recorded'}`}</option>)}
          </select>
        </label>}
        {unavailable && (needsOverride ? <label className="lifecycle-checkbox">
          <input type="checkbox" checked={availabilityConfirmed} onChange={event => setAvailabilityConfirmed(event.target.checked)} />
          This engineer is unavailable. Confirm the supervisor override.
        </label> : <p>This engineer is marked unavailable. Check availability before proceeding.</p>)}
        {action === 'transfer_lead' && <p className="lifecycle-consequence" id="lifecycle-transfer-consequence"><strong>Before transferring</strong> The former lead will lose team membership and case access. The new lead takes ownership and the change is recorded in the timeline.</p>}
        {inspection && <>
          <label>Inspection finding<select id="lifecycle-finding" value={finding} onChange={event => setFinding(event.target.value as typeof finding)}>
            {lifecycleFindings.filter(option => !testCase || (option !== 'confirmed_fault' && option !== 'false_alarm'))
              .map(option => <option key={option} value={option}>{findingLabels[option]}</option>)}
          </select></label>
          {!testCase && <label className="lifecycle-checkbox">
            <input type="checkbox" checked={needsEvidence || verified} disabled={needsEvidence} onChange={event => setVerified(event.target.checked)} />
            I verified the finding against supporting evidence
          </label>}
          <label>Evidence reference{needsEvidence || verified ? ' (required)' : ' (optional)'}
            <input name="evidenceReference" maxLength={240} required={needsEvidence || verified} />
          </label>
          {finding === 'confirmed_fault' && <label>Confirmed root cause (optional)<input name="rootCause" maxLength={480} /></label>}
          <label>Documented maintenance action (optional)<input name="maintenanceAction" maxLength={800} /></label>
        </>}
        {action === 'close' && <p id="lifecycle-close-prerequisite">{blockedClose
          ? 'Before closing, record your own inspection from this assignment.'
          : 'Closure records your latest eligible inspection. Return-to-service authorization is separate.'}</p>}
        {action === 'reopen' && <p>Returns the case to Open and clears the current team. Completed records remain in the archive.</p>}
        {error && <p className="lifecycle-error" role="alert" tabIndex={-1} ref={feedback}>{error}</p>}
        <div className="lifecycle-submit">
          <button type="submit" className="action-button" aria-describedby={action === 'close' ? 'lifecycle-close-prerequisite' : action === 'transfer_lead' ? 'lifecycle-transfer-consequence' : undefined} disabled={!action || !view.actions.includes(action) || (needsPerson && people.length === 0)
            || (needsOverride && !availabilityConfirmed) || conflictRevision === view.revision}>{submitting ? 'Saving…' : action ? labels[action] : 'Save'}</button>
        </div>
      </fieldset>
      </form>}
    </div>
    {loading && <p role="status">Refreshing investigation…</p>}
  </dialog>;
}
