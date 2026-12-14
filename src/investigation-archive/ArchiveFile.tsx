import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { EngineerDialog } from '../AlertRecordDialogs';
import { alertDetailsLink, evidenceLink, evidenceRecords } from '../detailRoutes';
import { alerts } from '../fleet';
import { archiveStatusLabels, describeMatch, isConnectedArchiveRecord, type ArchiveEntry, type ArchiveRecord } from './archive';

const dateDisplay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const timeDisplay = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

const sourceLabels: Record<ArchiveRecord['source']['kind'], string> = {
  'illustrative-history': 'Illustrative archive record',
  'training-alert': 'Illustrative alert',
  'review-active': 'Current review session',
  'review-completion': 'Review-session completion',
  synthetic_training: 'Synthetic training record',
  operational: 'Authorized operational record',
  'synthetic-lifecycle': 'Synthetic lifecycle test record',
};

export function archiveDate(date: string) {
  return dateDisplay.format(new Date(date));
}

export function ArchiveStatus({ status }: { status: ArchiveRecord['status'] }) {
  return <span className="archive-status" data-status={status}>{archiveStatusLabels[status]}</span>;
}

export default function ArchiveFile({ entry, full, detailHref }: { entry: ArchiveEntry; full?: boolean; detailHref: string }) {
  const { record, match } = entry;
  const [engineerOpen, setEngineerOpen] = useState(false);
  const lead = record.participants.find(person => person.id === record.leadId);
  const subject = lead ?? record.participants[0];
  const evidence = record.source.kind === 'illustrative-history'
    ? evidenceRecords.find(item => item.id === record.source.recordId) : undefined;
  const connected = isConnectedArchiveRecord(record);
  const limitLabel = record.source.kind === 'operational' ? 'documented limit' : 'example limit';
  const activeAlert = !connected && !evidence && alerts.find(item => item.alert.id === record.alertId);
  const investigationHref = record.investigationHref ?? (activeAlert ? alertDetailsLink(activeAlert) : undefined);

  return <article className="archive-file" id="archive-selected-file" aria-labelledby="archive-file-title" data-case-id={record.id}>
    <div className="archive-file-label"><span>{full ? 'Full investigation' : 'Investigation file'}</span><span>{record.alertId}</span></div>
    <h2 id="archive-file-title">{record.title}</h2>
    <div className="archive-file-context">
      <p>{record.engineId} · <time dateTime={record.date}>{archiveDate(record.date)}</time></p>
      <ArchiveStatus status={record.status} />
    </div>
    {match && <p className="archive-match">{describeMatch(match, connected)}</p>}
    <section className="archive-outcome" aria-labelledby="archive-outcome-title">
      <h3 id="archive-outcome-title">Case outcome</h3>
      <p className="archive-outcome-note">
        <strong>{record.inspectionOutcome
          ? `${record.source.kind === 'illustrative-history' || record.source.kind === 'synthetic_training' ? 'Sample outcome' : 'Inspection outcome'} · ${record.inspectionOutcome}`
          : 'No verified maintenance outcome recorded'}</strong>
        <span>{record.confirmedCause ?? (record.status === 'resolved' ? 'Investigation closed · Root cause not documented' : 'Root cause not documented')}</span>
      </p>
    </section>
    <dl className="archive-file-facts">
      {record.documentedFinding && <div><dt>Documented finding</dt><dd>{record.documentedFinding}</dd></div>}
      <div><dt>Maintenance action</dt><dd>{record.maintenanceAction ?? 'Not documented'}</dd></div>
      <div><dt>Inspection verification</dt><dd>{record.verification ?? 'Not available'}</dd></div>
    </dl>
    <div className="archive-team">
      {record.participants.length > 0 && <ul aria-label="Recorded participants">
        {record.participants.map(person => <li key={person.id} title={person.name}>
          <span aria-hidden="true">{person.initials}</span><span className="screen-reader-only">{person.name}</span>
        </li>)}
      </ul>}
      <div>
        {subject && evidence && !lead ? <button type="button" className="archive-participant" onClick={() => setEngineerOpen(true)}>{subject.name}</button>
          : <strong>{subject?.name ?? 'No team recorded'}</strong>}
        {subject && <span>{lead ? 'Lead engineer' : 'Recorded participant'}</span>}
      </div>
      {lead && <span className="archive-team-count">{record.participants.length} team {record.participants.length === 1 ? 'member' : 'members'}</span>}
    </div>
    <p className="archive-file-source">{sourceLabels[record.source.kind]}</p>
    {full ? <>
      <section className="archive-full-evidence" aria-labelledby="archive-evidence-title">
        <h3 id="archive-evidence-title">Recorded evidence</h3>
        {record.observations?.length ? <ul>
          {record.observations.map(observation => <li key={`${observation.id ?? `${observation.sensor}-${observation.flight}`}`}>
            {observation.flight != null ? `Flight ${observation.flight}` : observation.observedAt ? archiveDate(observation.observedAt) : 'Date unavailable'} · {observation.sensor} · {observation.approximate ? '≈' : ''}{observation.reading} {observation.unit}{observation.limit !== undefined && ` (${limitLabel} ${observation.limit} ${observation.unit})`}
          </li>)}
        </ul> : <p>Quantitative observations unavailable.</p>}
        {record.evidenceNote && <p>{record.evidenceNote}.</p>}
        {record.completedAt && <p>Review completed {archiveDate(record.completedAt)} at {timeDisplay.format(new Date(record.completedAt))} UTC.
          {record.source.recordedAt && ` Scenario recorded ${archiveDate(record.source.recordedAt)}.`}</p>}
        {evidence && <a className="archive-text-link" href={evidenceLink(evidence)}>View historical sensor evidence <ArrowRight size={15} aria-hidden="true" /></a>}
        {investigationHref && <a className="archive-text-link" href={investigationHref}>Open current alert <ArrowRight size={15} aria-hidden="true" /></a>}
      </section>
      {record.completedAt && <p className="archive-closure-note">Investigation closure is an administrative record. See the documented finding and verification above. Return-to-service authorization is separate.</p>}
      <section className="archive-activity" aria-labelledby="archive-timeline-title">
        <h3 id="archive-timeline-title">Investigation timeline</h3>
        {record.activity?.length ? <ol>{[...record.activity].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ at, actor, action }, index) => <li key={`${at}-${index}`}>
          <time dateTime={at}>{archiveDate(at)}, {timeDisplay.format(new Date(at))} UTC</time>
          <span><strong>{action}</strong><small>{actor}</small></span>
        </li>)}</ol> : <p>No authorized activity is recorded for this file.</p>}
      </section>
    </> : <a className="archive-file-link" href={detailHref}>
      Open full investigation <ArrowRight size={20} aria-hidden="true" />
    </a>}
    {engineerOpen && evidence && <EngineerDialog record={evidence} onClose={() => setEngineerOpen(false)} />}
  </article>;
}
