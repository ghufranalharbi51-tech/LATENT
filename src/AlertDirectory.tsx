import { ArrowRight, Bell, Radar } from 'lucide-react';
import { alertDetailsLink, engineDetailsLink } from './detailRoutes';
import { alerts, type Engine } from './fleet';

export default function AlertDirectory({ engine }: { engine: Engine }) {
  return (
    <div className="alert-directory">
      <section className="engine-panel directory-context" aria-labelledby="directory-title">
        <span className="workflow-icon"><Radar size={21} aria-hidden="true" /></span>
        <p className="instrument-label">{engine.aircraft} / {engine.id}</p>
        <h2 id="directory-title">No active alert for this aircraft</h2>
        <p>This view keeps the selected aircraft in context. Open Engine Details to review its available evidence.</p>
        <a className="action-button" href={engineDetailsLink(engine)}>Open {engine.id} <ArrowRight size={16} aria-hidden="true" /></a>
      </section>
      <section className="engine-panel directory-alerts" aria-labelledby="directory-alerts">
        <h2 id="directory-alerts"><Bell size={18} aria-hidden="true" /> Active alerts on other aircraft</h2>
        {alerts.map(item => (
          <a key={item.id} className={`directory-alert severity-${item.severity}`} href={alertDetailsLink(item)}>
            <span className="severity-dot" aria-hidden="true" />
            <span><strong>{item.alert.title}</strong><small>{item.alert.id} / {item.aircraft} / {item.id}</small></span>
            <ArrowRight size={16} aria-hidden="true" />
          </a>
        ))}
      </section>
    </div>
  );
}
