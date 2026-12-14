import { ArrowRight, ChevronDown } from 'lucide-react';
import CmapssExplorer from './CmapssExplorer';
import { assistantLink, engineDetailsLink } from './detailRoutes';
import { engineUnit, fleet, hasAlert, type AlertEngine, type Engine } from './fleet';
import './engine-details.css';

export function EngineSelector({ engine, engines = fleet }: { engine?: Engine; engines?: readonly Engine[] }) {
  return <div className="analytics-header-context">
    {engine && <p className="engine-identity" data-engine={engine.id}>
      {engine.aircraft && `${engine.aircraft} / `}{engine.id} <span>{engineUnit(engine) !== undefined ? `NASA FD001 · Test unit ${engineUnit(engine)} · Simulation` : 'Verified FD001 mapping unavailable'}</span>
    </p>}
    <div className="analytics-engine-picker">
      <label className="screen-reader-only" htmlFor="analytics-engine">Select engine</label>
      <select id="analytics-engine" value={engine?.id ?? ''} onChange={event => {
        const item = engines.find(entry => entry.id === event.target.value);
        if (item) window.location.hash = engineDetailsLink(item);
      }}>
        {!engine && <option value="" disabled>Select engine</option>}
        {engines.map(item => <option key={item.id} value={item.id}>{item.id} · {engineUnit(item) === undefined ? 'FD001 unavailable' : `FD001 unit ${engineUnit(item)}`}</option>)}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </div>
  </div>;
}

export default function EngineDetails({ engine, requestedSensor, onViewAlert }: {
  engine: Engine | undefined;
  requestedSensor?: string;
  onViewAlert: (engine: AlertEngine) => void;
}) {
  if (!engine) return (
    <section className="engine-panel engine-route-error" aria-labelledby="engine-error-title">
      <h2 id="engine-error-title">Engine unavailable</h2>
      <p>Select an aircraft from Fleet operations.</p>
      <a className="action-button engine-back-link" href="#dashboard">Back to fleet</a>
    </section>
  );

  const related = hasAlert(engine) ? engine : undefined;
  const unit = engineUnit(engine);
  return (
    <>
      {unit === undefined ? <section className="cmapss-explorer" aria-label="FD001 evidence unavailable">
        <p className="cmapss-status" role="status">No verified FD001 mapping for {engine.id}. Simulator readings and predictions are unavailable.</p>
      </section> : <CmapssExplorer engine={engine.id} unitId={unit} requestedSensor={requestedSensor} />}
      <div className="analytics-case-links">
        <details className="engine-related" key={engine.id}>
          <summary>{engine.source === 'operational' ? 'Related investigation' : 'Training scenarios'}</summary>
          {related ? (
            <div className={`engine-related-record severity-${related.severity}`}>
              <div>
                <p className="engine-related-name"><strong>{related.alert.id}</strong> {related.alert.title}</p>
                <p className="engine-alert-recorded">{related.alert.date}{related.alert.flight != null && ` · Flight ${related.alert.flight}`} · {engine.source === 'operational' ? 'Operational record' : engine.source ? 'Synthetic training' : 'Illustrative'}</p>
              </div>
              <span className="engine-risk-badge">{related.severity[0].toUpperCase() + related.severity.slice(1)} priority</span>
              <button className="quiet-button" type="button" onClick={() => onViewAlert(related)}>Investigate alert <ArrowRight size={14} aria-hidden="true" /></button>
            </div>
          ) : <p>No {engine.source === 'operational' ? 'authorized investigation' : 'active training alert'} for {engine.id}.</p>}
        </details>
        <a href={assistantLink(engine)}>Analyze proposal <ArrowRight size={14} aria-hidden="true" /></a>
      </div>
    </>
  );
}
