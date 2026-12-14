import { useEffect, useState } from 'react';
import ObservationComparison from './ObservationComparison';
import { Activity, ArrowRight, Clock, Sparkles, UserRound } from 'lucide-react';
import type { OperationalProfile } from '../../shared/identity-contract';
import { isLifecycleTestCase } from '../../shared/investigation-lifecycle';
import LifecycleControls from './LifecycleControls';
import { simulationPersona } from '../engineer-profile/simulationPersona';
import InvestigationTeamActions from './InvestigationTeamActions';
import type { Ref } from 'react';
import type { WorkspaceCase, WorkspaceObservation } from '../../shared/operational-contract';
import { engineDetailsLink, historyLink, similarCasesLink, assistantLink } from '../detailRoutes';
import type { AlertEngine } from '../fleet';
import SensorTrendChart from '../SensorTrendChart';
import { archiveStatusLabels } from '../investigation-archive/archive';
import { displayDate, findingLabels, inspectionStatus, observationSensor, recordedCaseId, verificationLabels } from '../workspaceData';

export default function RecordedInvestigation({ item, record, headingRef, identity, onSaved, onRefresh }: {
  item: AlertEngine; record: WorkspaceCase; headingRef: Ref<HTMLHeadingElement>;
  identity?: OperationalProfile; onSaved: (message: string, returnToDashboard?: boolean) => void; onRefresh: () => void;
}) {
  const testCase = isLifecycleTestCase(record.id);
  const training = item.source === 'synthetic_training' || testCase;
  const measured = record.observations.filter(sample => sample.kind !== 'approximate_history');
  const comparisons = measured.filter(sample => sample.limit !== null);
  const over = comparisons.filter(sample => sample.limit !== null && sample.value > sample.limit);
  const currentTeam = record.team.map(member => {
    const persona = record.status !== 'closed' && (item.source === 'operational' || testCase)
      ? simulationPersona(identity?.datasetKey, member.staffId) : undefined;
    return { ...member, displayName: persona?.name ?? member.displayName, photoUrl: persona?.photoUrl };
  });
  const lead = currentTeam.find(member => member.role === 'lead');
  const completion = record.completions.find(entry => entry.number === record.currentInspection);
  const caseHref = completion ? `${historyLink(item)}?case=${recordedCaseId(record.id, completion.number)}&view=full` : historyLink(item);
  const source = testCase ? 'Synthetic lifecycle test case' : training ? 'Synthetic training case' : 'Authorized operational record';

  return <div className="investigation-workspace">
    <section className="investigation-identity" aria-label="Alert reference" data-alert={record.id} data-engine={item.id} data-priority={record.priority}>
      <div>
        <p className="investigation-kicker">{record.id} / Alert investigation</p>
        <h1 ref={headingRef} tabIndex={-1}>{record.title}</h1>
        <p className="investigation-identity-context">{item.id}{record.flight !== null && ` · Flight ${record.flight}`} · {displayDate(record.createdAt)}</p>
      </div>
      <span className="investigation-priority">{record.priority[0].toUpperCase() + record.priority.slice(1)} priority</span>
    </section>
    <section className="investigation-trigger" aria-labelledby="alert-evidence-title">
      <div className="investigation-section-heading">
        <h2 id="alert-evidence-title">Trigger analysis</h2>
        <span>{comparisons.length ? `${over.length} threshold exceedance${over.length === 1 ? '' : 's'}` : 'Documented comparison unavailable'}</span>
      </div>
      {measured.length ? <div className="investigation-trigger-readings">
        {measured.map(sample => <article key={sample.id} className="investigation-reading">
          <h3>{observationSensor(sample)}</h3>
          <div className="investigation-reading-values">
            <dl><dt>{training ? 'Example limit' : 'Documented limit'}</dt><dd>{sample.limit === null ? 'Unavailable' : `${sample.limit} ${sample.unit}`}</dd></dl>
            <ArrowRight size={26} aria-hidden="true" />
            <dl data-exceeded={sample.limit !== null && sample.value > sample.limit}><dt>Recorded reading</dt>
              <dd>{sample.value} <small>{sample.unit}</small></dd></dl>
          </div>
          {sample.limit !== null && sample.value > sample.limit && <p className="investigation-exceedance">Limit exceeded by
            <strong>+{Number((sample.value - sample.limit).toPrecision(10))} {sample.unit}</strong></p>}
        </article>)}
      </div> : <div className="investigation-no-evidence alert-evidence-empty">
        <p><strong>No data available</strong></p><p>No measured observation is documented for this alert.</p>
      </div>}
      <p className="investigation-uncertainty">{completion?.rootCause ? `Recorded root cause · ${completion.rootCause}` : 'Root cause unconfirmed'}</p>
    </section>
    <div className="investigation-lower">
      <section className="investigation-history" aria-labelledby="investigation-history-title">
        <h2 id="investigation-history-title">Evidence history</h2>
        <div className="investigation-chart"><RecordedEvidence observations={record.observations} training={training} /></div>
        <div className="investigation-actions">
          <a href={engineDetailsLink(item)}><Activity size={18} aria-hidden="true" /> Investigate engine</a>
          <a href={similarCasesLink(item)}><Clock size={16} aria-hidden="true" /> Similar cases</a>
          <a href={assistantLink(item) + '?' + new URLSearchParams({ alert: record.id })}><Sparkles size={16} aria-hidden="true" /> Decision Assistant</a>
        </div>
      </section>
      <aside className="investigation-team" aria-labelledby="operational-team-title">
        <header><h2 id="operational-team-title">Investigation team</h2>
          <span>{archiveStatusLabels[inspectionStatus[record.status]]}</span></header>
        <div className="investigation-team-identity">
          <div className="investigation-avatars">
            {currentTeam.length ? currentTeam.map(member => <span className="investigation-avatar" title={member.displayName}
              aria-label={member.displayName} key={member.staffId}>{member.photoUrl
                ? <img className="simulation-persona-image" src={member.photoUrl} alt="" />
                : member.displayName.split(/\s+/).slice(0, 2).map(part => part[0]).join('')}</span>)
              : <span className="investigation-avatar" data-empty aria-hidden="true"><UserRound size={20} /></span>}
          </div>
          <div><strong>{lead?.displayName ?? 'Unassigned'}</strong><p>{lead ? 'Lead engineer' : 'Awaiting assignment'}</p></div>
        </div>
        <dl className="investigation-team-metric">
          {record.deadline && <div><dt>{training ? 'Training assignment deadline' : 'Assignment deadline'}</dt>
            <dd><time dateTime={record.deadline}>{new Date(record.deadline).toISOString().replace('T', ' ').slice(0, 16)} UTC</time></dd></div>}
          {record.assignedAt && <div><dt>Assigned</dt><dd>{displayDate(record.assignedAt)}</dd></div>}
          {completion && <div><dt>Inspection outcome</dt><dd>{findingLabels[completion.finding]} · {verificationLabels[completion.verification]}</dd></div>}
        </dl>
        {identity?.role === 'supervisor' && record.status === 'open' && record.deadline &&
          <DeadlineReadout deadline={record.deadline} training={training} />}
        {currentTeam.length > 1 && <details><summary>Recorded team members</summary><ul>
          {currentTeam.map(member => <li key={member.staffId}>{member.displayName} · {member.role}</li>)}</ul></details>}
        {identity && (item.source === 'operational' || testCase)
          ? <LifecycleControls item={record} caseHref={caseHref} identity={identity} onSaved={onSaved} onRefresh={onRefresh} />
          : <><InvestigationTeamActions caseHref={caseHref} /><p className="investigation-fixture-note">Read-only investigation</p></>}
      </aside>
    </div>
    <p className="investigation-scenario-note">{source}{record.sourceAlertId && ` · Read-only V1 sensor evidence ${record.sourceAlertId}`}
      {' · Separate from NASA FD001 simulation evidence'}</p>
  </div>;
}

function RecordedEvidence({ observations, training }: { observations: readonly WorkspaceObservation[]; training: boolean }) {
  const first = observations.find(sample => sample.sensor === 'EGT') ?? observations[0];
  const related = first ? observations.filter(sample => sample.sensor === first.sensor && sample.unit === first.unit).sort((a, b) =>
    a.flight !== null && b.flight !== null ? a.flight - b.flight : (a.at ?? '').localeCompare(b.at ?? '')) : [];
  const group = related.filter(sample => sample.flight !== null);
  const flights = new Map<number, number>();
  for (const sample of group) flights.set(sample.flight!, (flights.get(sample.flight!) ?? 0) + 1);
  const samples = group.filter(sample => flights.get(sample.flight!) === 1).map(sample => ({
    step: sample.flight!, value: sample.value, approximate: sample.kind === 'approximate_history',
  }));
  const limit = first?.limit != null && related.every(sample => sample.limit === first.limit) ? first.limit : undefined;
  const ticks = [...new Set([...samples.map(sample => sample.value), ...(limit === undefined ? [] : [limit])])].sort((a, b) => a - b);
  return <>
    {first && related.length <= 2 && <ObservationComparison unit={first.unit} limit={limit}
      limitLabel={training ? 'Example threshold' : 'Recorded threshold'}
      points={related.map(point => ({
        label: point.flight !== null ? `Flight ${point.flight}` : point.at ? displayDate(point.at) : 'Recorded observation',
        value: point.value, approximate: point.kind === 'approximate_history',
      }))} />}
    {first && related.length > 2 && samples.length > 0 && <SensorTrendChart sensor={observationSensor(first)} legend="Recorded observations"
      unit={first.unit} axes={{ x: 'Flight', y: first.unit }} samples={samples}
      stepTicks={samples.map(sample => sample.step)} valueTicks={ticks} markersOnly
      flightEvidence={limit === undefined ? undefined : { limit, gap: 'Only documented observations shown', plotNote: 'Only documented observations shown' }}
      noData={<p>No evidence history for this alert.</p>} />}
    {observations.length ? <details className="investigation-source">
      <summary>All recorded observations</summary>
      <ul>{observations.map(sample => <li key={sample.id}>
        {sample.flight !== null ? `Flight ${sample.flight}` : sample.at ? displayDate(sample.at) : 'Date unavailable'} · {observationSensor(sample)} · {sample.kind === 'approximate_history' ? '≈' : ''}{sample.value} {sample.unit}
        {sample.limit !== null && ` · ${training ? 'Example' : 'Documented'} limit ${sample.limit} ${sample.unit}`}
      </li>)}</ul>
    </details> : <p className="investigation-no-evidence">No evidence history for this alert.</p>}
  </>;
}

function DeadlineReadout({ deadline, training }: { deadline: string; training: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const minutes = Math.ceil((Date.parse(deadline) - now) / 60_000);
  return <p className="investigation-deadline" data-overdue={minutes <= 0 || undefined}>
    <strong>{minutes <= 0 ? 'Assignment overdue' : minutes < 60 ? `${minutes} min remaining`
      : `${Math.floor(minutes / 60)} h ${minutes % 60} min remaining`}</strong>
    <small>{training ? 'Simulation deadline' : 'Recorded assignment deadline'}</small>
  </p>;
}
