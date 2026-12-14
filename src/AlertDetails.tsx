import type { OperationalProfile } from '../shared/identity-contract';
import { useRef, useState, type Ref } from 'react';
import { AdaptiveNotice } from './adaptive/AdaptiveTools';
import { EvidenceHistory, TriggerAnalysis } from './alert-investigation/AlertEvidence';
import RecordedInvestigation from './alert-investigation/RecordedInvestigation';
import InvestigationTeam from './alert-investigation/InvestigationTeam';
import type { Investigation, InvestigationCommand } from './alert-investigation/model';
import { CaseRecordDialog } from './AlertRecordDialogs';
import { historyLink, type EvidenceRecord } from './detailRoutes';
import type { AlertEngine } from './fleet';
import { alertSensorEvidence } from './sensorEvidence';
import './alert-investigation/alert-investigation.css';

type AlertDetailsProps = {
  item?: AlertEngine;
  record: Investigation;
  headingRef: Ref<HTMLHeadingElement>;
  onCommand: (actorId: string, command: InvestigationCommand) => string | undefined;
  identity?: OperationalProfile;
  onLifecycleSaved: (message: string, returnToDashboard?: boolean) => void;
  refreshWorkspace: () => void;
};

function UnavailableCase() {
  return (
    <section className="engine-panel" aria-labelledby="alert-error-title">
      <h2 id="alert-error-title">Alert unavailable</h2>
      <p>This alert could not be found. Select an alert from the Dashboard.</p>
      <a className="action-button alert-action-link" href="#alerts">Back to Dashboard alerts</a>
    </section>
  );
}

export function HistoricalEvidence({ record, currentAlert }: { record?: EvidenceRecord; currentAlert: AlertEngine }) {
  const [caseOpen, setCaseOpen] = useState(false);
  const caseButton = useRef<HTMLButtonElement>(null);
  if (!record) return <UnavailableCase />;

  return (
    <section className="historical-evidence" aria-labelledby="data-availability">
      <h2 id="data-availability">Data availability <span>/</span> {record.id}</h2>
      <div className="historical-no-data">
        <h3>No data available</h3>
        <p>Sensor trend samples were not supplied for this historical record.</p>
        <p>LATENT cannot draw a reliable EGT or vibration trend for this case.</p>
        <p className="historical-note">The recorded outcome remains available. Missing measurements are not estimated.</p>
      </div>
      <AdaptiveNotice page="alert-evidence" kinds={['sensor-evidence']}
        action={{ label: 'Open case record', onClick: () => setCaseOpen(true) }}
        onDismiss={() => caseButton.current?.focus({ preventScroll: true })} />
      <dl className="historical-record">
        <div><dt>Alert</dt><dd>{record.id}</dd></div>
        <div><dt>Engine</dt><dd>{record.engine.id}</dd></div>
        <div><dt>Recorded outcome</dt><dd>{record.outcome}</dd></div>
      </dl>
      <div className="alert-actions historical-actions">
        <a className="action-button alert-action-link" href={historyLink(currentAlert)}>Back to Alert History</a>
        <button className="action-button" type="button" ref={caseButton} onClick={() => setCaseOpen(true)}>Open case record</button>
      </div>
      {caseOpen && <CaseRecordDialog record={record} onClose={() => setCaseOpen(false)} />}
    </section>
  );
}

export default function AlertDetails({ item, record, headingRef, onCommand, identity, onLifecycleSaved, refreshWorkspace }: AlertDetailsProps) {
  if (!item || (identity && !item.record?.currentRead)) return <UnavailableCase />;
  if (item.record) return <RecordedInvestigation item={item} record={item.record} headingRef={headingRef}
    identity={identity} onSaved={onLifecycleSaved} onRefresh={refreshWorkspace} />;

  const { alert } = item;
  const evidence = alertSensorEvidence(alert.id);
  return <div className="investigation-workspace">
    <section className="investigation-identity" aria-label="Alert reference" data-alert={alert.id} data-engine={item.id} data-priority={item.severity}>
      <div>
        <p className="investigation-kicker">{alert.id} / Alert investigation</p>
        <h1 ref={headingRef} tabIndex={-1}>{alert.title}</h1>
        <p className="investigation-identity-context">{item.id} · Flight {alert.flight} · {alert.date}</p>
      </div>
      <span className="investigation-priority">{item.severity === 'high' ? 'High' : 'Medium'} priority</span>
    </section>
    <TriggerAnalysis evidence={evidence} recordedOutcome={'recordedOutcome' in alert ? alert.recordedOutcome : undefined} />
    <div className="investigation-lower">
      <EvidenceHistory item={item} evidence={evidence} />
      {identity ? <aside className="investigation-team" aria-labelledby="operational-team-title">
        <header><h2 id="operational-team-title">Investigation team</h2></header>
        <p>Operational team records are unavailable.</p>
        <a className="investigation-team-link" href={historyLink(item)}>View illustrative case records</a>
      </aside> : <InvestigationTeam item={item} record={record} onCommand={onCommand} />}
    </div>
    <p className="investigation-scenario-note">Illustrative training scenario</p>
  </div>;
}
