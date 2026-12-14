import { useLayoutEffect, useRef, useState } from 'react';
import { Check, Ellipsis, UserRound, X } from 'lucide-react';
import AlertHandling from '../AlertHandling';
import { InspectionOutcomeDialog } from '../AlertRecordDialogs';
import { historyLink } from '../detailRoutes';
import type { AlertEngine } from '../fleet';
import { colleagueProfileLink } from '../engineer-profile/model';
import { escalationFixtures, escalationReadout, escalationScenarios, previewEngineers, type EscalationScenario } from './fixtures';
import { canManageInvestigation, investigationStatus, type Investigation, type InvestigationCommand } from './model';
import InvestigationTeamActions from './InvestigationTeamActions';

const engineerName = (id?: string) => previewEngineers.find(person => person.id === id)?.name;
type PreviewActorId = (typeof previewEngineers)[number]['id'];

export default function InvestigationTeam({ item, record, onCommand }: {
  item: AlertEngine;
  record: Investigation;
  onCommand: (actorId: PreviewActorId, command: InvestigationCommand) => string | undefined;
}) {
  const [actorId, setActorId] = useState<PreviewActorId>(previewEngineers[0].id);
  const [escalation, setEscalation] = useState<EscalationScenario>(item.alert.id === 'ALT-001' ? 'remaining' : 'unavailable');
  const [management, setManagement] = useState(false);
  const manageButton = useRef<HTMLButtonElement>(null);
  const actor = previewEngineers.find(person => person.id === actorId) ?? previewEngineers[0];
  const lead = previewEngineers.find(person => person.id === record.leadId);
  const members = lead ? [lead, ...previewEngineers.filter(person => record.collaboratorIds.includes(person.id))] : [];

  return <>
    <aside className="investigation-team" aria-labelledby="investigation-team-title" data-status={record.status}>
      <header>
        <h2 id="investigation-team-title">Investigation team</h2>
        <span className="investigation-team-status" role="status">{investigationStatus[record.status]}</span>
      </header>
      <div className="investigation-team-identity">
        <div className="investigation-avatars">
          {!lead && <span className="investigation-avatar" data-empty aria-hidden="true"><UserRound size={20} /></span>}
          {members.map(person => <a key={person.id} className="investigation-avatar" title={person.name}
            href={colleagueProfileLink(person.id)} aria-label={`View ${person.name} review profile`}
            data-lead={person.id === lead?.id || undefined}>{person.initials}</a>)}
          {record.status === 2 && <span className="investigation-avatar" aria-hidden="true"><Check size={20} /></span>}
        </div>
        <div><strong>{lead?.name ?? 'Unassigned'}</strong><p>{lead ? 'Lead engineer' : 'Awaiting assignment'}</p></div>
      </div>
      <dl className="investigation-team-metric">
        <div>{lead ? <><dt>Team members</dt><dd>{String(members.length).padStart(2, '0')}</dd></>
          : <><dt>Simulated escalation</dt><dd data-escalation={escalation}>{escalationReadout(escalation)}</dd></>}</div>
      </dl>
      <InvestigationTeamActions caseHref={historyLink(item)} primary={
        <button type="button" className="investigation-team-link investigation-team-primary" ref={manageButton} aria-haspopup="dialog"
          onClick={() => setManagement(true)}>{record.status === 2 ? 'View investigation' : 'Manage investigation'}</button>
      } />
      <p className="investigation-fixture-note">Local review fixture</p>
    </aside>
    {management && <ManagementDialog item={item} record={record} actor={actor} escalation={escalation}
      onChangeActor={setActorId} onChangeEscalation={setEscalation} onCommand={command => onCommand(actorId, command)}
      onClose={() => {
        setManagement(false);
        manageButton.current?.focus();
      }} />}
  </>;
}

function ManagementDialog({ item, record, actor, escalation, onChangeActor, onChangeEscalation, onCommand, onClose }: {
  item: AlertEngine;
  record: Investigation;
  actor: (typeof previewEngineers)[number];
  escalation: EscalationScenario;
  onChangeActor: (id: PreviewActorId) => void;
  onChangeEscalation: (scenario: EscalationScenario) => void;
  onCommand: (command: InvestigationCommand) => string | undefined;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const memberField = useRef<HTMLSelectElement>(null);
  const outcomeButton = useRef<HTMLButtonElement>(null);
  const [outcomeOpen, setOutcomeOpen] = useState(false);
  const [person, setPerson] = useState('');
  const [teamAction, setTeamAction] = useState<'add' | 'reassign'>('add');
  const [error, setError] = useState<string>();
  const allowed = canManageInvestigation(record, actor);
  const canEdit = allowed && record.status === 1;
  const available = previewEngineers.filter(engineer => engineer.eligible && engineer.id !== record.leadId);

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    title.current?.focus();
  }, []);

  function handleMember(command: InvestigationCommand) {
    setError(onCommand(command));
    setPerson('');
    memberField.current?.focus();
  }

  return <dialog ref={dialog} className="investigation-management" aria-labelledby="investigation-management-title"
    onClose={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="investigation-management-header">
      <div><p>{item.alert.id} · {item.id}</p>
        <h2 id="investigation-management-title" ref={title} tabIndex={-1}>{record.status === 2 ? 'Investigation record' : 'Manage investigation'}</h2></div>
      <button className="quiet-button" type="button" aria-label="Close investigation" onClick={() => dialog.current?.close()}><X size={19} aria-hidden="true" /></button>
    </header>
    <details className="investigation-session-options" open>
      <summary>Review session <Ellipsis size={16} aria-hidden="true" /></summary>
      <div className="investigation-preview-controls">
      <p>Review fixture · Changes apply only to this session.</p>
      <label className="investigation-field">Preview as <select value={actor.id} onChange={event => {
        onChangeActor(event.target.value as PreviewActorId);
        setError(undefined);
      }}>
        {previewEngineers.map(engineer => <option key={engineer.id} value={engineer.id}>{engineer.name}</option>)}
      </select></label>
      </div>
    </details>
    {allowed ? <AlertHandling status={record.status} outcome={record.outcome}
      onStatusChange={(target, outcome) => onCommand({ kind: 'status', target, outcome })} />
      : <p className="investigation-readonly" role="status">Read only · {investigationStatus[record.status]}. Only an eligible engineer can start a review. The assigned lead manages it.</p>}
    {record.status === 0 ? <label className="investigation-field investigation-escalation-control">Escalation fixture
      <select value={escalation} onChange={event => onChangeEscalation(event.target.value as EscalationScenario)}>
        {escalationScenarios.map(scenario => <option key={scenario} value={scenario}>{escalationFixtures[scenario].label}</option>)}
      </select>
      <small>{escalationReadout(escalation)} · Fixed review example</small>
    </label> : <>
      <section className="investigation-management-team" aria-labelledby="investigation-management-team-title">
        <h3 id="investigation-management-team-title">Current team</h3>
        <p className="investigation-demo-lead"><strong>{engineerName(record.leadId)}</strong><span>Lead engineer</span></p>
        {record.collaboratorIds.length > 0 && <ul>
          {record.collaboratorIds.map(id => <li key={id}>{engineerName(id)} · Collaborator
            {canEdit && <details className="investigation-member-menu">
              <summary aria-label={`Actions for ${engineerName(id)}`}><Ellipsis size={17} aria-hidden="true" /></summary>
              <button className="quiet-button" type="button" aria-label={`Remove ${engineerName(id)}`}
                onClick={() => handleMember({ kind: 'remove', engineerId: id })}>Remove collaborator</button>
            </details>}
          </li>)}
        </ul>}
        {canEdit && <div className="investigation-member-controls">
          <label className="investigation-field">Engineer <select ref={memberField} value={person} onChange={event => {
            setPerson(event.target.value);
            setError(undefined);
          }}>
            <option value="">Choose an engineer</option>
            {available.map(engineer => <option key={engineer.id} value={engineer.id}>{engineer.name}</option>)}
          </select></label>
          <label className="investigation-field">Role action <select id="review-team-action" value={teamAction} onChange={event => {
            setTeamAction(event.target.value === 'reassign' ? 'reassign' : 'add');
            setError(undefined);
          }}>
            <option value="add">Add collaborator</option>
            <option value="reassign">Reassign lead</option>
          </select></label>
          <button type="button" className="action-button" disabled={!person || (teamAction === 'add' && record.collaboratorIds.includes(person))}
            onClick={() => handleMember({ kind: teamAction, engineerId: person })}>
            {teamAction === 'add' ? 'Add collaborator' : 'Reassign lead'}
          </button>
        </div>}
        {error && <p className="investigation-error" role="alert">{error}</p>}
      </section>
      <section className="investigation-outcome" aria-label="Inspection outcome">
        <div><h3>Inspection outcome</h3><p>{record.outcome ?? 'Awaiting inspection outcome'}</p></div>
        {canEdit && <button className="quiet-button" type="button" ref={outcomeButton} onClick={() => setOutcomeOpen(true)}>Record outcome</button>}
      </section>
    </>}
    {record.events.length > 0 && <details className="investigation-activity">
      <summary>Session activity</summary>
      <ol>{[...record.events].reverse().map(({ at, actorId, command, state }, index) => <li key={`${at}-${index}`}>
        <time dateTime={at}>{new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
        <strong>{engineerName(actorId)}</strong> · {command.kind === 'status' ? investigationStatus[state.status]
          : command.kind === 'outcome' ? `Outcome recorded · ${command.outcome}`
          : `${{ add: 'Collaborator added', remove: 'Collaborator removed', reassign: 'Lead reassigned' }[command.kind]} · ${engineerName(command.engineerId)}`}
        {command.kind === 'status' && state.status === 2 && <span> · {state.outcome} · Team: {[state.leadId, ...state.collaboratorIds].map(engineerName).join(', ')}</span>}
      </li>)}</ol>
    </details>}
    {outcomeOpen && <InspectionOutcomeDialog item={item} onRecord={outcome => onCommand({ kind: 'outcome', outcome })}
      onClose={() => { setOutcomeOpen(false); outcomeButton.current?.focus(); }} />}
  </dialog>;
}
