import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown, Pencil, TriangleAlert } from 'lucide-react';
import { criteria, compatibilityWeights, criterionNames, type Compatibility } from '../../shared/compatibility';
import { hypothesisQuestion, renderEvidenceReferences, summarizeDecisionObservation, type DecisionResponse, type Evidence } from '../../shared/decision-contract';
import type { engineBenchmarkEvidence } from '../../shared/engine-simulation';
import { useAdaptiveUx } from '../adaptive/AdaptiveProvider';
import { AdaptiveNotice } from '../adaptive/AdaptiveTools';

type Snapshot = ReturnType<typeof engineBenchmarkEvidence>;

const evidenceNames = {
  illustrative: 'Illustrative maintenance record',
  'simulator-reading': 'FD001 simulator observation',
  'model-prediction': 'Stored benchmark estimate',
  'training-record': 'Synthetic training observation',
  'operational-record': 'Documented operational observation',
};

const dispositionLabels: Record<DecisionResponse['disposition'], string> = {
  'supported-for-review': 'Supported for engineering review',
  'insufficient-evidence': 'Insufficient evidence',
  'unsupported-proposal': 'Outside maintenance review scope',
};

const ratings = ['Actionable', 'Partially useful', 'Not useful'];
const feedbackReasons = ['Clear reasoning', 'Good alternatives', 'Needs more evidence', 'Cost/time unclear', 'Recommendation too generic', 'Low confidence'];
const tabs = [
  { id: 'reasoning', name: 'Reasoning' },
  { id: 'evidence', name: 'Evidence' },
  { id: 'steps', name: 'Next Steps' },
] as const;
type Tab = (typeof tabs)[number]['id'];

function EvidenceList({ items }: { items: readonly Evidence[] }) {
  return <ul className="da-evidence">
    {items.map(item => <li key={item.id} data-source={item.source} data-evidence-id={item.id}>
      <div><strong>{item.label}</strong><small>{evidenceNames[item.source]} · <code>{item.id}</code></small></div>
      <span>{item.value}</span>
    </li>)}
  </ul>;
}

function Feedback() {
  const { observe, clear } = useAdaptiveUx();
  const [rating, setRating] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<'required' | 'submitted'>();
  const ratingField = useRef<HTMLSelectElement>(null);

  return <details className="da-feedback-disclosure">
    <summary>Give feedback <ChevronDown size={14} aria-hidden="true" /></summary>
    <form className="da-feedback" noValidate onSubmit={event => {
      event.preventDefault();
      if (!rating) {
        setMessage('required');
        observe('review-rating');
        ratingField.current?.focus();
        return;
      }
      clear('review-rating');
      setMessage('submitted');
    }}>
      <label>Usefulness rating
        <select value={rating} ref={ratingField} required aria-invalid={message === 'required' || undefined}
          aria-describedby="da-feedback-status" onChange={event => {
            setRating(event.target.value);
            setMessage(undefined);
          }}>
          <option value="">Choose a rating</option>
          {ratings.map(option => <option key={option}>{option}</option>)}
        </select>
      </label>
      <label>Reason (optional)
        <select value={reason} onChange={event => {
          setReason(event.target.value);
          setMessage(undefined);
        }}>
          <option value="">Choose a reason</option>
          {feedbackReasons.map(option => <option key={option}>{option}</option>)}
        </select>
      </label>
      <button className="quiet-button" type="submit">Submit feedback</button>
      <p id="da-feedback-status" role="status" className={message === 'required' ? 'da-error' : undefined}>
        {message === 'required' ? 'Select a review rating before submitting.'
          : message === 'submitted' ? 'Feedback recorded in this session.'
          : 'Feedback stays in this session. Saved Friction Log snapshots are separate.'}
      </p>
    </form>
    <AdaptiveNotice page="decision-assistant" kinds={['review-rating']}
      onDismiss={() => ratingField.current?.focus({ preventScroll: true })} />
  </details>;
}

function CompatibilityRing({ value }: { value?: number | null }) {
  const [animated, setAnimated] = useState(0);
  const visible = value !== undefined && value !== null;
  useEffect(() => {
    if (value == null) return;
    const start = performance.now();
    let frame = 0;
    const animate = (time: number) => {
      const progress = Math.min(1, (time - start) / 520);
      setAnimated(value * (1 - (1 - progress) ** 3));
      if (progress < 1) frame = requestAnimationFrame(animate);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) setAnimated(value);
    else frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  const percent = animated.toLocaleString('en-GB', { maximumFractionDigits: 2 }) + '%';
  return <div className="da-instrument da-ring" data-state="result">
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle className="da-ring-track" cx="60" cy="60" r="51" />
      {visible && <circle className="da-ring-progress" cx="60" cy="60" r="51" pathLength="100"
        strokeDasharray={`${animated || .001} 100`} transform="rotate(-90 60 60)" />}
    </svg>
    <div className="da-ring-label">
      <strong aria-hidden="true">{visible ? percent : '—'}</strong>
      <span>{visible && <span className="screen-reader-only">{value}% </span>}Compatibility{visible ? '' : ' unavailable'}</span>
    </div>
  </div>;
}

function Findings({ result }: { result: DecisionResponse }) {
  const primary = result.compatibility?.primary;
  if (!primary || result.disposition === 'unsupported-proposal') return null;
  const observations = result.caseReview?.findings ?? result.evidence.filter(item => result.evidenceIds.includes(item.id))
    .flatMap(item => summarizeDecisionObservation(item) ?? []).slice(0, 2);
  return <div className="da-findings">
    <section aria-labelledby="da-strengths">
      <h3 id="da-strengths"><CheckCircle2 size={20} aria-hidden="true" /> Documented findings</h3>
      <ul>
        {observations.length ? observations.map(text => <li key={text}>{text}</li>)
          : <li>{primary.ratings.evidenceSupport.reasoning}</li>}
      </ul>
    </section>
    <section aria-labelledby="da-limitations">
      <h3 id="da-limitations"><TriangleAlert size={20} aria-hidden="true" /> What can be reviewed</h3>
      <ul><li>{primary.ratings.prerequisites.reasoning}</li></ul>
    </section>
  </div>;
}

function IntelligentAssessment({ result, headingRef }: {
  result: DecisionResponse;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return <section className="assistant-panel da-assessment" aria-label="Intelligent Assessment" data-disposition={result.disposition}>
    <CompatibilityRing value={result.compatibility?.primary.score} />
    <div className="da-outcome">
      <h2 id="assistant-result-title" ref={headingRef} tabIndex={-1}>{dispositionLabels[result.disposition]}</h2>

      <p className="da-scope-note">{result.compatibility ? 'Provisional educational rubric' : 'Compatibility scoring unavailable'}</p>
      {result.caseReview?.ai.status === 'unavailable' && <p role="status">AI analysis is unavailable. Verified case findings remain available.</p>}
    </div>
    <dl className="da-breakdown" aria-label="Assessment breakdown">
      {criteria.map(key => {
        const rating = result.compatibility?.primary.ratings[key].rating;
        return <div className="da-breakdown-row" key={key}>
          <dt>{criterionNames[key]}</dt>
          <dd className="da-breakdown-value">
            <span className="da-meter" aria-hidden="true">{typeof rating === 'number' && <span style={{ width: `${rating / 4 * 100}%` }} />}</span>
            <span>{typeof rating === 'number' ? `${rating}/4` : rating === 'unknown' ? 'Unknown' : '—'}</span>
          </dd>
        </div>;
      })}
    </dl>
  </section>;
}

function ApproachEvidence({ result, index }: { result: DecisionResponse; index: number }) {
  const review = result.engineering;
  if (!review) return null;
  const render = (text: string) => renderEvidenceReferences(text, result.evidence);
  return <>
    <p>{render(review.alternativeNotes[index])}</p>
    {review.alternativeNeeds && <p><strong>{result.caseReview ? 'Record requirements' : 'Evidence needed'}</strong> · {render(review.alternativeNeeds[index])}</p>}
    {review.alternativeLimits && <p><strong>Limit</strong> · {render(review.alternativeLimits[index])}</p>}
  </>;
}

function Alternatives({ result, proposal, scored }: { result: DecisionResponse; proposal?: string; scored: number[] }) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const approaches = [proposal ?? result.intendedAction, ...scored.map(index => result.reviewOptions[index])];
  const matrices = [result.compatibility?.primary, ...scored.map(index => result.compatibility?.alternatives[index])];

  return <aside className="assistant-panel da-alternatives" aria-labelledby="da-alternatives-title">
    <h2 id="da-alternatives-title">Engineering Alternatives</h2>
    <fieldset className="da-options">
      <legend className="screen-reader-only">Approach to explore</legend>
      {approaches.map((option, index) => <label key={index} className="da-option" data-selected={index === selectedIndex}>
        <input className="screen-reader-only" type="radio" name="da-approach" checked={index === selectedIndex} onChange={() => setSelectedIndex(index)} />
        <span className="da-option-copy">
          <strong>{index === 0 ? proposal ? 'Your proposal' : 'Suggested approach' : `Alternative ${index}`}</strong>
          <span>{option}</span>
        </span>
        <span className="da-option-score">{matrices[index]?.score == null ? 'Unavailable' : `${matrices[index]?.score}%`}</span>
        <span className="da-meter" aria-hidden="true" />
      </label>)}
    </fieldset>
    <section className="da-selected" aria-label="Selected approach" aria-live="polite">
      <h3>Selected approach</h3>
      {selectedIndex === 0 && matrices[0] && <p>{matrices[0].ratings.evidenceSupport.reasoning}</p>}
      {selectedIndex > 0 && <ApproachEvidence result={result} index={scored[selectedIndex - 1]} />}
      {matrices[selectedIndex] && <RubricDetails matrix={matrices[selectedIndex]} />}
    </section>
  </aside>;
}

function RubricDetails({ matrix }: { matrix: Compatibility }) {
  return <details className="da-analysis-detail">
    <summary>Scoring details</summary>
    <p>Weighted ratings on a scale from zero to four. Compatibility is an educational measure of alignment with the case evidence. Repair effect remains unknown.</p>
    {matrix.score === null && <p>The available case evidence or rubric ratings do not support a score.</p>}
    <ul>{criteria.map(key => <li key={key}><strong>{criterionNames[key]} ({compatibilityWeights[key]}%)</strong> · {matrix.ratings[key].rating} · {matrix.ratings[key].reasoning}
      {matrix.ratings[key].evidenceIds.length > 0 && <small> · {matrix.ratings[key].evidenceIds.join(', ')}</small>}</li>)}</ul>
  </details>;
}

function ExploreAnalysis({ result, proposal, snapshot, engineLink, unscored }: {
  result: DecisionResponse;
  proposal?: string;
  snapshot: Snapshot;
  engineLink: string;
  unscored: number[];
}) {
  const [active, setActive] = useState<Tab>('reasoning');
  const scoped = result.disposition === 'unsupported-proposal';
  const benchmark: Evidence[] = snapshot ? [
    { id: 's_3', source: 'simulator-reading', label: 'Simulator T30', value: `${snapshot.readings.s_3} °R` },
    { id: 'benchmark_rul', source: 'model-prediction', label: 'Stored GAT + GRU RUL', value: `${snapshot.rul.toFixed(2)} cycles` },
  ] : [];
  const context = benchmark.filter(item => !result.evidence.some(record => record.id === item.id));
  const ai = result.caseReview?.ai;
  const selectedEvidence = ai?.status === 'available' ? result.evidence.filter(item => ai.evidenceIds.includes(item.id)) : [];

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const positions = new Map([
      ['ArrowLeft', (index + tabs.length - 1) % tabs.length],
      ['ArrowRight', (index + 1) % tabs.length],
      ['Home', 0],
      ['End', tabs.length - 1],
    ]);
    const next = positions.get(event.key);
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[next];
    setActive(tab.id);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#da-tab-${tab.id}`)?.focus();
  }

  return <div className="da-explore">
    <div className="da-tabs" role="tablist" aria-label="Analysis details">
      {tabs.map(({ id, name }, index) => <button type="button" role="tab" key={id}
        id={`da-tab-${id}`} aria-controls={`da-panel-${id}`} aria-selected={active === id} tabIndex={active === id ? 0 : -1}
        onClick={() => setActive(id)} onKeyDown={event => moveTab(event, index)}>
        {name}
      </button>)}
    </div>

    <div className="da-tab-panel" id="da-panel-reasoning" role="tabpanel" aria-labelledby="da-tab-reasoning" hidden={active !== 'reasoning'} tabIndex={0}>
      {result.caseReview && <h3>Case evidence assessment</h3>}
      <p>{renderEvidenceReferences(result.rationale, result.evidence)}</p>
      {result.caseReview && result.caseReview.questions.length > 0 && <>
        <h3>Questions for review</h3>
        <ul>{result.caseReview.questions.map(question => <li key={question}>{question}</li>)}</ul>
      </>}
      {result.engineering && result.engineering.hypotheses.length > 0 && <>
        <h3>Hypotheses to distinguish</h3>
        <ul>{result.engineering.hypotheses.map((item, index) => <li key={index}>{renderEvidenceReferences(hypothesisQuestion(item), result.evidence)}</li>)}</ul>
      </>}
      {(!result.caseReview || ai?.status === 'available') && <p><strong>{result.caseReview ? 'AI-selected review focus' : 'Interpreted action'}</strong> · {result.intendedAction}</p>}
      {selectedEvidence.length > 0 && <p><strong>Records selected by the AI</strong> · {selectedEvidence.map(item => item.label).join(', ')}</p>}
      {proposal && <details className="da-analysis-detail">
        <summary>Full proposal <ChevronDown size={14} aria-hidden="true" /></summary>
        <p className="da-full-proposal">{proposal}</p>
      </details>}
      {result.compatibility && <RubricDetails matrix={result.compatibility.primary} />}
    </div>

    <div className="da-tab-panel" id="da-panel-evidence" role="tabpanel" aria-labelledby="da-tab-evidence" hidden={active !== 'evidence'} tabIndex={0}>
      {result.evidence.length > 0 ? <>
        <h3>{result.caseReview ? 'Available records' : 'Cited in this assessment'}</h3>
        <EvidenceList items={result.evidence} />
      </> : <p>No evidence records cited.</p>}
      {!scoped && (snapshot ? <>
        <h3>Assigned FD001 test unit {snapshot.input.unitId} · Cycle {snapshot.input.cycle}</h3>
        <p>Simulator evidence characterizes the benchmark case. Aircraft assessment requires independent records.</p>
        {context.length > 0 && <EvidenceList items={context} />}
        <a className="quiet-button da-evidence-link" href={engineLink}>Open engine evidence <ArrowRight size={15} aria-hidden="true" /></a>
      </> : <p>Verified FD001 snapshot unavailable.</p>)}
    </div>

    <div className="da-tab-panel" id="da-panel-steps" role="tabpanel" aria-labelledby="da-tab-steps" hidden={active !== 'steps'} tabIndex={0}>
      {result.missingInformation.length > 0 && <>
        <h3>Records still needed</h3>
        <ul>{result.missingInformation.map((item, index) => <li key={index}>{item}</li>)}</ul>
      </>}
      {unscored.length > 0 && <>
        <h3>Further approaches</h3>
        <p>Compatibility is unavailable for these approaches. Review their evidence requirements before comparing scores.</p>
        <ul>{unscored.map(index => <li key={index}>
          <strong>{result.reviewOptions[index]}</strong>
          <ApproachEvidence result={result} index={index} />
        </li>)}</ul>
      </>}
      {!result.reviewOptions.length && result.engineering?.alternativeGap && <p>{result.engineering.alternativeGap}</p>}
      {result.engineering && <p><strong>Maintenance readiness</strong> · {result.engineering.readiness}</p>}
      {!result.missingInformation.length && !result.engineering && <p>{result.rationale}</p>}
    </div>
    <Feedback />
  </div>;
}

export function AssessmentResults({ result, proposal, engineId, alertId, snapshot, engineLink, headingRef, onEdit }: {
  result: DecisionResponse;
  proposal?: string;
  engineId: string;
  alertId?: string;
  snapshot: Snapshot;
  engineLink: string;
  headingRef: Ref<HTMLHeadingElement>;
  onEdit: () => void;
}) {
  const scored: number[] = [];
  const unscored: number[] = [];
  result.reviewOptions.forEach((_, index) => {
    (result.compatibility?.alternatives[index]?.score == null ? unscored : scored).push(index);
  });
  return <div id="result" className="da-result">
    <div className="da-submitted" aria-label="Submitted proposal">
      <div><strong>{engineId}</strong><span>{alertId ?? 'No active alert'}</span></div>
      <p><span className="screen-reader-only">Submitted proposal · </span>{proposal ?? 'Case-based suggestion'}</p>
      <button className="quiet-button" type="button" onClick={onEdit}><Pencil size={15} aria-hidden="true" /> {proposal ? 'Edit Proposal' : 'Back to Assistant'}</button>
    </div>
    <IntelligentAssessment result={result} headingRef={headingRef} />
    <div className="da-result-grid" data-has-alternatives={scored.length > 0}>
      <section className="da-main" aria-labelledby="da-engineering-assessment">
        <h2 id="da-engineering-assessment">Assessment Details</h2>
        <Findings result={result} />
        <ExploreAnalysis result={result} proposal={proposal} snapshot={snapshot} engineLink={engineLink} unscored={unscored} />
      </section>
      {scored.length > 0 && <Alternatives result={result} proposal={proposal} scored={scored} />}
    </div>
  </div>;
}
