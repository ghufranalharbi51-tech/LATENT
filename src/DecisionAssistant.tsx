import { isLifecycleTestCase } from '../shared/investigation-lifecycle';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Sparkles, X } from 'lucide-react';
import type { DecisionResponse } from '../shared/decision-contract';
import { maxProposalLength } from '../shared/decision-contract';
import { benchmarkEvidenceForUnit } from '../shared/engine-simulation';
import { isProposalIssue, validateProposal, type ProposalIssue } from '../shared/proposal-validation';
import { useAdaptiveUx } from './adaptive/AdaptiveProvider';
import { AdaptiveContrastNotice, AdaptiveNotice } from './adaptive/AdaptiveTools';
import { useTaskDwell } from './adaptive/useTaskDwell';
import { analyzeProposal, DecisionRequestError, proposalIssueMessages } from './decisionClient';
import { AiCore } from './decision-assistant/AiCore';
import { flushSync } from 'react-dom';
import { AssessmentResults } from './decision-assistant/AssessmentResults';
import { alertDetailsLink, engineDetailsLink } from './detailRoutes';
import { engineUnit, hasAlert, type Engine } from './fleet';
import { findingLabels, inspectionStatus, observationSensor, verificationLabels } from './workspaceData';
import { archiveStatusLabels } from './investigation-archive/archive';
import { egtUpperLimit, illustrativeLatestEgt, illustrativeVibration } from './sensorEvidence';

import { exampleProposal } from './decision-assistant/exampleProposal';
const proposalSignals = ['proposal-required', 'proposal-invalid', 'proposal-hesitation'] as const;

const trainingReadings = [
  { label: 'Training EGT', reading: `${illustrativeLatestEgt.value} °C`, limit: `${egtUpperLimit} °C` },
  { label: 'Training vibration', reading: `${illustrativeVibration.value} mm/s`, limit: `${illustrativeVibration.upperLimit} mm/s` },
];

function EngineeringContext({ engine, snapshot }: {
  engine: Engine;
  snapshot: ReturnType<typeof benchmarkEvidenceForUnit>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const alert = hasAlert(engine) ? engine.alert : undefined;
  const hasReadings = !engine.source && engine.id === 'ENG-001';
  const current = engine.record;
  const samples = current?.observations ?? [];
  const outcome = current?.completions.find(entry => entry.number === current.currentInspection);
  const caseSource = engine.record && isLifecycleTestCase(engine.record.id) ? 'Synthetic lifecycle test case'
    : engine.source === 'operational' ? 'Authorized operational case' : 'Synthetic training case';
  const latestBySensor = new Map<string, (typeof samples)[number]>();
  for (const sample of samples) {
    const key = `${sample.sensor}/${sample.unit}`;
    const previous = latestBySensor.get(key);
    if (!previous || (sample.flight ?? 0) > (previous.flight ?? 0)
      || (sample.at && Date.parse(sample.at) > Date.parse(previous.at ?? ''))) latestBySensor.set(key, sample);
  }
  const summary = engine.source ? [...latestBySensor.values()].slice(0, 2).map(sample => ({
    label: observationSensor(sample),
    reading: `${sample.kind === 'approximate_history' ? '≈' : ''}${sample.value} ${sample.unit}`,
    limit: sample.limit === null ? undefined : `${sample.limit} ${sample.unit}`,
  })) : trainingReadings;

  return <section className="da-context" aria-labelledby="da-context-title">
    <div className="da-context-heading">
      <h3 id="da-context-title">Engineering context</h3>
      <button className="quiet-button da-text-action" type="button" ref={trigger} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>View Evidence <ArrowUpRight size={15} aria-hidden="true" /></button>
    </div>
    <dl className="da-readings" aria-label="Engineering readings">
      <div className="da-reading">
        <dt>{engine.source === 'operational' ? 'Recorded alert' : 'Training alert'}</dt>
        <dd><strong data-kind={alert ? 'alert' : undefined}>{hasReadings ? 'High EGT' : alert ? engine.status : 'None'}</strong>
          <span>{current ? archiveStatusLabels[inspectionStatus[current.status]] : alert ? 'Cause unconfirmed' : engine.source ? 'No authorized case attached' : 'No active training alert'}</span>
        </dd>
      </div>
      {summary.map(({ label, reading, limit }, index) => <div className="da-reading" key={`${label}-${index}`}>
        <dt>{label}</dt>
        <dd><strong data-kind={hasReadings && index === 0 ? 'alert' : undefined}>{engine.source || hasReadings ? reading : 'Unavailable'}</strong>
          <span>{engine.source ? limit ? `${engine.source === 'operational' ? 'Documented' : 'Example'} limit ${limit}` : 'Limit unavailable' : hasReadings ? `Example limit ${limit}` : 'Illustrative reading unavailable'}</span>
        </dd>
      </div>)}
      <div className="da-reading">
        <dt>Benchmark RUL</dt>
        <dd><strong data-kind={snapshot ? 'benchmark' : undefined}>{snapshot ? `${snapshot.rul.toFixed(2)} cycles` : 'Unavailable'}</strong>
          <span>{snapshot ? `FD001 · Test unit ${snapshot.input.unitId}` : 'Verified snapshot unavailable'}</span>
        </dd>
      </div>
    </dl>

    <dialog className="da-evidence-dialog" aria-labelledby="da-evidence-title" ref={dialog}
      onClose={() => trigger.current?.focus()}>
      <header className="da-evidence-heading">
        <h2 id="da-evidence-title">Case evidence</h2>
        <button className="quiet-button" type="button" aria-label="Close evidence" autoFocus
          onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="da-evidence-group">
        <h3>{engine.source ? caseSource : 'Illustrative training case'}</h3>
        {alert ? <p>{alert.id} · {alert.title} · {engine.severity === 'high' ? 'High' : 'Medium'}</p>
          : <p>No active training alert.</p>}
        {outcome && <p>Recorded inspection · {findingLabels[outcome.finding]} · {verificationLabels[outcome.verification]}</p>}
        {engine.source ? (samples.length ? <dl className="da-evidence-readings">{samples.map(sample => <div key={sample.id}>
          <dt>{observationSensor(sample)}{sample.flight !== null && ` · Flight ${sample.flight}`}</dt>
          <dd>{sample.kind === 'approximate_history' ? '≈' : ''}{sample.value} {sample.unit}
            {sample.limit !== null && ` · ${engine.source === 'operational' ? 'Documented' : 'Example'} limit ${sample.limit} ${sample.unit}`}</dd>
        </div>)}</dl> : <p>No quantitative evidence recorded for this context.</p>) : hasReadings ? <>
          <dl className="da-evidence-readings">
            {trainingReadings.map(({ label, reading, limit }) => <div key={label}>
              <dt>{label}</dt><dd>{reading} · Example limit {limit}</dd>
            </div>)}
          </dl>
          <p>The training EGT reading exceeds its example limit. Root cause is unconfirmed.</p>
        </> : <p>{engine.id === 'ENG-002' ? 'Measured vibration unavailable. The alert records elevated vibration.' : 'No illustrative measurements for this case.'}</p>}
        {hasAlert(engine) && <a href={alertDetailsLink(engine)}>Open alert details <ArrowUpRight size={13} aria-hidden="true" /></a>}
      </div>
      <div className="da-evidence-group">
        <h3>FD001 benchmark</h3>
        {snapshot ? <>
          <p>Test unit {snapshot.input.unitId} · Terminal cycle {snapshot.input.cycle}</p>
          <dl className="da-evidence-readings">
            <div><dt>Simulator T30</dt><dd>{snapshot.readings.s_3} °R</dd></div>
            <div><dt>Stored GAT + GRU RUL</dt><dd>{snapshot.rul.toFixed(2)} cycles</dd></div>
          </dl>
          <p>Simulator evidence describes the assigned benchmark case. Aircraft assessment requires independent records.</p>
          <a href={engineDetailsLink(engine)}>Open simulator evidence <ArrowUpRight size={13} aria-hidden="true" /></a>
        </> : <p>Verified snapshot unavailable.</p>}
      </div>
    </dialog>
  </section>;
}

export default function DecisionAssistant({ engine, engineerName }: { engine?: Engine; engineerName?: string }) {
  const { observe, clear, notice } = useAdaptiveUx();
  const showProposalErrorHelp = notice?.page === 'decision-assistant' &&
    (notice.kind === 'proposal-required' || notice.kind === 'proposal-invalid');
  const showProposalDwellHelp = notice?.page === 'decision-assistant' && notice.kind === 'proposal-hesitation';
  const showProposalHelp = showProposalErrorHelp || showProposalDwellHelp;
  const [submittedMode, setSubmittedMode] = useState<'evaluate' | 'suggest'>('evaluate');
  const [proposal, setProposal] = useState('');
  const [validation, setValidation] = useState<ProposalIssue>();
  const [result, setResult] = useState<DecisionResponse>();
  const [error, setError] = useState<DecisionRequestError>();
  const [pending, setPending] = useState(false);
  const activeSubmission = useRef<AbortController | ProposalIssue | null>(null);
  const analyzed = !!result;
  const entered = proposal.trim().length > 0;
  const proposalDwell = useTaskDwell('proposal-hesitation', !entered && !pending && !analyzed && !showProposalHelp);
  const sample = engine && benchmarkEvidenceForUnit(engineUnit(engine));

  useEffect(() => () => {
    if (activeSubmission.current instanceof AbortController) activeSubmission.current.abort();
  }, []);
  const input = useRef<HTMLTextAreaElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const movedFocus = useRef(false);

  useLayoutEffect(() => {
    if (analyzed) resultHeading.current?.focus();
    else if (movedFocus.current) input.current?.focus();
    movedFocus.current = analyzed;
  }, [analyzed]);

  useLayoutEffect(() => {
    if (validation && !pending) input.current?.focus();
  }, [validation, pending]);

  if (!engine) {
    return (
      <section className="assistant-panel assistant-unavailable" aria-labelledby="assistant-unavailable-title">
        <h2 id="assistant-unavailable-title">Engine unavailable</h2>
        <p>Select an engine from the Dashboard to continue.</p>
        <a className="assistant-button" href="#dashboard">Back to Dashboard</a>
      </section>
    );
  }

  const alert = hasAlert(engine) ? engine.alert : undefined;

  function clearValidation() {
    if (typeof activeSubmission.current === 'string') activeSubmission.current = null;
    setValidation(undefined);
  }

  function rejectProposal(issue: ProposalIssue) {
    activeSubmission.current = issue;
    setValidation(issue);
    observe(issue === 'proposal_required' ? 'proposal-required' : 'proposal-invalid');
  }

  async function analyze(mode: 'evaluate' | 'suggest') {
    if (!engine || activeSubmission.current instanceof AbortController || (mode === 'evaluate' && activeSubmission.current)) return;
    if (mode === 'suggest') clearValidation();
    setSubmittedMode(mode);
    proposalDwell.cancel();
    clear('proposal-hesitation');
    setError(undefined);
    const issue = mode === 'evaluate' ? validateProposal(proposal) : undefined;
    if (issue) {
      rejectProposal(issue);
      return;
    }

    const controller = new AbortController();
    activeSubmission.current = controller;
    setPending(true);
    try {
      const context = { engineId: engine.id, ...(engine.record?.currentRead && { alertId: engine.record.id }) };
      const analysis = await analyzeProposal(mode === 'suggest' ? { ...context, mode } : { ...context, mode, proposal },
        AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]));
      if (!controller.signal.aborted) {
        clear('proposal-required');
        clear('proposal-invalid');
        if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const transition = document.startViewTransition(() => {
            if (!controller.signal.aborted) flushSync(() => setResult(analysis));
          });
          await transition.updateCallbackDone;
        } else setResult(analysis);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (failure instanceof DecisionRequestError && isProposalIssue(failure.code)) rejectProposal(failure.code);
        else setError(failure instanceof DecisionRequestError ? failure
          : new DecisionRequestError('AI analysis is unavailable. Try again later.', 'provider_unavailable'));
      }
    } finally {
      if (!controller.signal.aborted) {
        if (activeSubmission.current === controller) activeSubmission.current = null;
        setPending(false);
      }
    }
  }

  const fieldDescription = [
    'da-proposal-count', 'da-provider-notice', validation && 'assistant-proposal-help',
    showProposalHelp && 'adaptive-proposal-notice',
  ].filter(Boolean).join(' ');

  return <div className="da-preview">
    {result ? <AssessmentResults result={result} proposal={submittedMode === 'evaluate' ? proposal.trim() : undefined} engineId={engine.id}
      alertId={alert?.id} snapshot={sample} engineLink={engineDetailsLink(engine)}
      headingRef={resultHeading} onEdit={() => setResult(undefined)} /> :
      <section id="entry" className="da-entry" aria-labelledby="da-welcome-title">
        <div className="da-welcome">
          <div className="da-core-position"><AiCore pending={pending} /></div>
          <h2 id="da-welcome-title">{engineerName ? `Welcome, ${engineerName}.` : 'Welcome to LATENT Intelligence.'}</h2>
        </div>

        <form className="assistant-proposal da-proposal" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void analyze('evaluate'); }} aria-busy={pending} noValidate>
          <div className="da-editor" data-invalid={Boolean(validation)}>
            <label className="screen-reader-only" htmlFor="assistant-proposal">Your proposal</label>
            <textarea id="assistant-proposal" ref={input} value={proposal} readOnly={pending}
              placeholder="Describe your proposed maintenance action…" aria-invalid={validation ? true : undefined}
              aria-describedby={fieldDescription}
              onFocus={proposalDwell.onFocus} onBlur={proposalDwell.onBlur} onInput={proposalDwell.onInput}
              onChange={event => {
                if (showProposalDwellHelp && event.target.value.trim()) clear('proposal-hesitation');
                setProposal(event.target.value);
                clearValidation();
                setError(undefined);
              }} />
            <div className="da-editor-action">
              <button className="action-button assistant-analyze" type="submit" disabled={pending || Boolean(validation)}>
                {pending ? 'Analyzing…' : error?.code === 'validation_unavailable' ? 'Retry validation'
                  : error?.code === 'invalid_ai_response' ? 'Retry analysis' : 'Analyze Proposal'}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="da-editor-meta">
            <button className="quiet-button da-text-action" type="button" disabled={pending} onClick={() => {
              clear('proposal-hesitation');
              setProposal(exampleProposal(engine));
              clearValidation();
              setError(undefined);
              input.current?.focus();
            }}><Sparkles size={15} aria-hidden="true" /> Try example</button>
            <p id="da-provider-notice">Use fictional scenarios. Proposals go to the configured AI provider.</p>
            <span id="da-proposal-count" data-over={proposal.length > maxProposalLength}>
              {proposal.length} / {maxProposalLength}<span className="screen-reader-only"> characters</span>
            </span>
          </div>
          <button className="quiet-button da-text-action da-suggest-link" type="button" disabled={pending}
            onClick={() => void analyze('suggest')}>Not sure where to start? <ArrowRight size={14} aria-hidden="true" /></button>
          {validation && <div className="da-validation">
            <p className="da-error" id="assistant-proposal-help" aria-live="polite">{proposalIssueMessages[validation]}</p>
            {validation === 'proposal_required' && <button type="button" className="quiet-button da-text-action assistant-secondary" onClick={() => {
              clearValidation();
              input.current?.focus();
            }}>Clear validation</button>}
          </div>}
          {error && <p className="da-error" role="alert">{error.message}</p>}
          <AdaptiveNotice id="adaptive-proposal-notice" page="decision-assistant" kinds={proposalSignals}
            onDismiss={() => input.current?.focus({ preventScroll: true })} />
          <AdaptiveContrastNotice page="decision-assistant" onOverride={() => input.current?.focus()} />
        </form>
        {pending && <p className="screen-reader-only assistant-pending" role="status">Reviewing the assigned engine evidence…</p>}
        <EngineeringContext engine={engine} snapshot={sample} />
      </section>}
  </div>;
}
