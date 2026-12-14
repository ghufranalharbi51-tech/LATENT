import { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ChartNoAxesCombined, Filter, RefreshCw } from 'lucide-react';
import { profileContextHeader } from '../../shared/identity-contract';
import { readUxMonitoring, uxMonitoringPath, type UxMonitoring } from '../../shared/ux-monitoring';
import './monitoring.css';

const demoTasks = [
  { label: 'Recognize urgent alert', attempts: 40, completed: 36, seconds: 23 },
  { label: 'Interpret engine RUL', attempts: 35, completed: 28, seconds: 41 },
  { label: 'Review AI assessment', attempts: 25, completed: 21, seconds: 52 },
];
const demoExits = [
  { label: 'Decision Assistant', visits: 25, exits: 6 },
  { label: 'Engine Analytics', visits: 35, exits: 4 },
  { label: 'Alert Details', visits: 30, exits: 3 },
  { label: 'Dashboard', visits: 40, exits: 2 },
];
const demoSentiment = [
  { label: 'Positive', count: 18 }, { label: 'Neutral', count: 5 }, { label: 'Negative', count: 2 },
];
const demoEvents = { repeatedErrors: 14, hesitation: 10, guidance: 24, contrast: 5 };
const percentage = (value: number, total: number) => `${Math.round(value / total * 100)}%`;
const demoCompleted = demoTasks.reduce((sum, task) => sum + task.completed, 0);
const demoAttempts = demoTasks.reduce((sum, task) => sum + task.attempts, 0);
const demoSeconds = Math.round(demoTasks.reduce((sum, task) => sum + task.completed * task.seconds, 0) / demoCompleted);
const demoResponses = demoSentiment.reduce((sum, item) => sum + item.count, 0);
const missing = '—';

export default function UxMonitoringPage({ context }: { context: string }) {
  const [mode, setMode] = useState<'live' | 'demo'>('live');
  const [data, setData] = useState<UxMonitoring>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  const demo = mode === 'demo';

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    setStatus('loading');
    void (async () => {
      try {
        const response = await fetch(uxMonitoringPath, {
          credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
          headers: { [profileContextHeader]: context },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (!response.ok) throw new Error('Monitoring unavailable');
        const value = readUxMonitoring(await response.json());
        if (!value) throw new Error('Invalid aggregate');
        if (!controller.signal.aborted) { setData(value); setStatus('ready'); }
      } catch {
        if (!controller.signal.aborted) { setData(undefined); setStatus('error'); }
      }
    })();
    return () => controller.abort();
  }, [context, demo, revision]);

  const aggregate = demo ? demoEvents : data;
  const max = Math.max(1, aggregate?.repeatedErrors ?? 0, aggregate?.hesitation ?? 0, aggregate?.guidance ?? 0, aggregate?.contrast ?? 0);
  const cards = [
    { label: 'Task completion rate', icon: CheckCircle2, value: demo ? percentage(demoCompleted, demoAttempts) : missing, note: demo ? `${demoCompleted} of ${demoAttempts} attempts` : 'No recorded task outcomes' },
    { label: 'Average time-on-task', icon: Clock3, value: demo ? `${demoSeconds} s` : missing, note: demo ? 'Across completed attempts' : 'No timed completed tasks' },
    { label: 'Rolling SUS score', icon: ChartNoAxesCombined, value: demo ? '77.5' : missing, note: demo ? 'Twenty simulated questionnaires' : 'No live SUS questionnaires' },
    { label: 'Highest screen drop-off', icon: Filter, value: demo ? percentage(demoExits[0].exits, demoExits[0].visits) : missing, note: demo ? demoExits[0].label : 'No tracked screen visits / exits' },
  ];
  const metrics = [
    { label: 'Repeated form errors', value: aggregate?.repeatedErrors, kind: 'friction' },
    { label: 'Dwell-time / hesitation alerts', value: aggregate?.hesitation, kind: 'friction' },
    { label: 'Contextual guidance', value: aggregate?.guidance, kind: 'adaptive' },
    { label: 'Automatic high contrast (identified)', value: aggregate?.contrast, kind: 'adaptive' },
  ];
  const modeStatus = demo ? 'Simulated data · Demonstration only' : status === 'loading'
    ? data ? 'Refreshing saved research events…' : 'Loading saved research events…'
    : status === 'error' ? 'Monitoring unavailable. Retry after checking the Phase 4 configuration.'
    : data?.events ? 'Connected · Aggregate research events only' : 'Connected · No saved events in this window.';

  return <section className="ux-monitoring" aria-label="UX monitoring dashboard" data-mode={mode}>
    <div className="uxm-heading">
      <div><p className="uxm-eyebrow">POST-LAUNCH MONITORING</p><p>Usability, interaction friction and adaptive interface performance.</p></div>
      <div className="uxm-window">
        <div className="uxm-modes" role="group" aria-label="Analytics source">
          <button className="quiet-button" type="button" aria-pressed={!demo} onClick={() => setMode('live')}>Live Data</button>
          <button className="quiet-button" type="button" aria-pressed={demo} onClick={() => setMode('demo')}>Demo Analytics</button>
        </div>
        <strong>{demo ? 'Simulated 30-day window' : 'Last 30 days · Live saved events'}</strong>
        {!demo && <>
          <span>{data ? `${data.accounts} contributing accounts · ${data.events} unique episodes` : 'Supabase research storage'}</span>
          <button className="quiet-button" type="button" onClick={() => setRevision(n => n + 1)} disabled={status === 'loading'}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
        </>}
      </div>
    </div>
    <p role="status" className="uxm-status">{modeStatus}</p>
    <div className="uxm-kpis">{cards.map(({ label, icon: Icon, value, note }) =>
      <article className="uxm-card" key={label}><div className="uxm-label">{label}<Icon size={17} aria-hidden="true" /></div>
        <strong className="uxm-value">{value}</strong><small>{note}</small></article>)}</div>
    <div className="uxm-matrix">
      <section className="uxm-card"><h2>Task performance</h2>
        <div className="uxm-table"><span>Task</span><span>Completion</span><span>Time</span>{demoTasks.map(task =>
          <div className="uxm-row" key={task.label}><strong>{task.label}</strong>
            <span>{demo ? percentage(task.completed, task.attempts) : missing}</span><span>{demo ? `${task.seconds} s` : missing}</span></div>)}</div>
        <p className="uxm-note">{demo ? 'Time averages use completed attempts.' : 'Not enough data · requires recorded task attempts and outcomes.'}</p>
      </section>
      <section className="uxm-card"><h2>Drop-off screens</h2>
        <div className="uxm-exits">{demoExits.map(screen => <div className="uxm-exit" key={screen.label}><span>{screen.label}</span>
          <span className="uxm-track" aria-hidden="true">{demo && <i style={{ width: percentage(screen.exits, screen.visits) }} />}</span>
          <strong>{demo ? percentage(screen.exits, screen.visits) : missing}</strong></div>)}</div>
        <p className="uxm-note">{demo ? 'Exits before completion divided by visits to each screen.' : 'Not enough data · exits and visits are not collected.'}</p>
      </section>
      <section className="uxm-card"><h2>Interaction friction &amp; adaptive UX</h2>
        <div className="uxm-friction">{['friction', 'adaptive'].map(kind => <div key={kind}>
          <h3>{kind === 'friction' ? 'Friction signals' : 'Adaptive UI triggers'}</h3>{metrics.filter(metric => metric.kind === kind).map(metric =>
            <div key={metric.label} className={'uxm-metric ' + kind}><div><span>{metric.label}</span><strong>{metric.value ?? missing}</strong></div>
              <span className="uxm-track" aria-hidden="true"><i style={{ width: percentage(metric.value ?? 0, max) }} /></span></div>)}</div>)}</div>
        <p className="uxm-note">Deduplicated trigger episodes. {demo ? 'Guidance covers the simulated form and hesitation episodes.'
          : data?.unclassifiedAccessibility ? `${data.unclassifiedAccessibility} other accessibility events are not counted as automatic contrast.`
          : 'Automatic contrast counts only identifiable triggers.'}</p>
      </section>
      <section className="uxm-card"><h2>User feedback sentiment</h2>
        <div className="uxm-feedback"><div className="uxm-donut" data-demo={demo || undefined}><strong>{demo ? demoResponses : missing}</strong><small>responses</small></div>
          <div>{demoSentiment.map(item => <div key={item.label} className="uxm-legend"><span>{item.label}</span><strong>{demo ? percentage(item.count, demoResponses) : missing}</strong></div>)}</div></div>
        <p className="uxm-note">{demo ? 'Share of simulated feedback responses.' : 'Not enough data · no collected sentiment ratings.'}</p>
      </section>
    </div>
    <div className="uxm-insight"><strong>Review priority</strong><span>{demo ? 'In this simulation, review Decision Assistant exits and repeated form errors.'
      : data?.events ? 'Use recorded friction episodes to guide the next usability test.' : 'Collect consented Friction Log events before drawing conclusions.'}</span></div>
    <footer>{demo ? 'Simulated data · Demo Analytics' : 'Phase 4 · Research only · Authorized aggregate data'}</footer>
  </section>;
}
