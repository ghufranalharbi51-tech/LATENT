import { Activity, ArrowRight, Clock, Info, Sparkles } from 'lucide-react';
import ObservationComparison from './ObservationComparison';
import { assistantLink, engineDetailsLink, similarCasesLink } from '../detailRoutes';
import type { AlertEngine } from '../fleet';
import { alertSensorEvidence, thresholdDifference } from '../sensorEvidence';

type Evidence = ReturnType<typeof alertSensorEvidence>;

export function TriggerAnalysis({ evidence, recordedOutcome }: { evidence: Evidence; recordedOutcome?: string }) {
  const readings = evidence?.readings.map(reading => ({
    ...reading, change: thresholdDifference(reading.observed, reading.limit, reading.precision),
  }));
  const count = readings?.filter(reading => reading.change > 0).length;

  return <section className="investigation-trigger" aria-labelledby="alert-evidence-title">
    <div className="investigation-section-heading">
      <div>
        <h2 id="alert-evidence-title">Trigger analysis</h2>
        <details className="investigation-source">
          <summary aria-label="Evidence source" title="Evidence source"><Info size={18} aria-hidden="true" /></summary>
          <p>Source: LATENT illustrative flight scenario. Flight measurements and example limits are separate from NASA FD001 simulation data.</p>
        </details>
      </div>
      <span>{count === undefined ? 'Quantitative evidence unavailable' : `${count} threshold exceedance${count === 1 ? '' : 's'}`}</span>
    </div>
    {readings ? <div className="investigation-trigger-readings">
      {readings.map(reading => <article className="investigation-reading" key={reading.id} data-sensor={reading.id}>
        <h3>{reading.name}</h3>
        <div className="investigation-reading-values">
          <dl><dt>Example limit</dt><dd>{reading.limit.toFixed(reading.precision)}<span> {reading.unit}</span></dd></dl>
          <ArrowRight size={31} aria-hidden="true" />
          <dl data-exceeded={reading.change > 0}><dt>Observed reading</dt>
            <dd>{reading.observed.toFixed(reading.precision)}<small> {reading.unit}</small></dd></dl>
        </div>
        {reading.change > 0 && <p className="investigation-exceedance">Limit exceeded by
          <strong>+{reading.change.toFixed(reading.precision)} {reading.unit}</strong></p>}
      </article>)}
    </div> : <div className="investigation-no-evidence alert-evidence-empty">
      <p><strong>No data available</strong></p>
      <p>Numerical readings and example limits were not supplied for this alert.</p>
      {recordedOutcome && <p>Illustrative case outcome · <strong>{recordedOutcome}</strong></p>}
    </div>}
    <p className="investigation-uncertainty">Root cause unconfirmed{readings && ' · Insufficient samples to establish duration'}</p>
  </section>;
}

export function EvidenceHistory({ evidence, item }: { evidence: Evidence; item: AlertEngine }) {
  return <section className="investigation-history" aria-labelledby="investigation-history-title">
    <h2 id="investigation-history-title">{evidence ? 'EGT evidence history' : 'Evidence history'}</h2>
    <div className="investigation-chart">
      {evidence ? <ObservationComparison unit="°C" limit={evidence.history.threshold} limitLabel="Example threshold"
        points={evidence.history.observations.map(point => ({ label: `Flight ${point.step}`, value: point.value, approximate: 'approximate' in point && point.approximate }))} />
        : <p className="investigation-no-evidence">No historical sensor samples are available for this alert.</p>}
    </div>
    <div className="investigation-actions">
      <a href={engineDetailsLink(item)}>
        <Activity size={18} aria-hidden="true" /> Investigate engine
      </a>
      <a href={similarCasesLink(item)}>
        <Clock size={16} aria-hidden="true" /> Similar cases
      </a>
      <a href={assistantLink(item)}><Sparkles size={16} aria-hidden="true" /> Decision Assistant</a>
    </div>
  </section>;
}
