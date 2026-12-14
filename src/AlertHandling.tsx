import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ClipboardList } from 'lucide-react';
import { handlingActions, handlingStatuses, type HandlingStatus } from './handlingWorkflow';
import { inspectionOutcomes, type InspectionOutcome } from './alert-investigation/model';

export type { HandlingStatus } from './handlingWorkflow';

type Props = {
  status: HandlingStatus;
  outcome?: InspectionOutcome;
  onStatusChange: (status: HandlingStatus, outcome?: InspectionOutcome) => string | undefined;
};

type Action = ReturnType<typeof handlingActions>[number];

export default function AlertHandling({ status, outcome, onStatusChange }: Props) {
  const [confirmation, setConfirmation] = useState<Action>();
  const [selectedOutcome, setSelectedOutcome] = useState<InspectionOutcome | ''>('');
  const [error, setError] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const statusLabel = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const applied = useRef(false);
  const outcomeField = useRef<HTMLSelectElement>(null);

  useLayoutEffect(() => {
    if (confirmation && !dialog.current?.open) dialog.current?.showModal();
  }, [confirmation]);

  return (
    <section className="alert-handling handling-workflow" aria-labelledby="handling-title">
      <div className="workflow-header">
        <span className="workflow-icon"><ClipboardList size={19} aria-hidden="true" /></span>
        <div><h3 id="handling-title">Handling status</h3></div>
        <strong className="workflow-current" ref={statusLabel} tabIndex={-1} aria-live="polite">{handlingStatuses[status]}</strong>
      </div>
      <ol className="workflow-steps" aria-label="Review progress">
        {handlingStatuses.map((label, index) => (
          <li key={label} data-complete={index < status} aria-current={index === status ? 'step' : undefined}>
            <span aria-hidden="true">{index < status ? <Check size={14} /> : index + 1}</span>{label}
          </li>
        ))}
      </ol>
      <div className="workflow-actions">
        {handlingActions(status).map((action, index) => (
          <button key={action.action} className={index === 0 ? 'action-button' : 'quiet-button'} type="button"
            onClick={event => {
              applied.current = false;
              trigger.current = event.currentTarget;
              setSelectedOutcome(outcome ?? '');
              setError(undefined);
              setConfirmation({ ...action });
            }}>
            {action.action}{index === 0 && <ArrowRight size={15} aria-hidden="true" />}
          </button>
        ))}
      </div>

      <dialog ref={dialog} className="handling-dialog workflow-dialog"
        aria-labelledby="update-handling-title" aria-describedby="update-handling-description"
        onClose={() => {
          if (!dialog.current?.open) (applied.current ? statusLabel.current : trigger.current)?.focus();
        }}>
        <span className="workflow-icon"><ClipboardList size={20} aria-hidden="true" /></span>
        <h2 id="update-handling-title">{confirmation?.action}</h2>
        <p id="update-handling-description">{confirmation?.target === 2
          ? 'Close this investigation in the review session. Airworthiness and return-to-service authorization require separate procedures.'
          : confirmation?.description}</p>
        {confirmation && <div className="workflow-transition">
          <span>{handlingStatuses[status]}</span><ArrowRight size={16} aria-hidden="true" />
          <strong>{handlingStatuses[confirmation.target]}</strong>
        </div>}
        <form noValidate onSubmit={event => {
          event.preventDefault();
          if (!confirmation) return;
          const issue = onStatusChange(confirmation.target, selectedOutcome || undefined);
          if (issue) {
            setError(issue);
            outcomeField.current?.focus();
            return;
          }
          applied.current = true;
          dialog.current?.close();
        }}>
          {confirmation?.target === 2 && <label className="investigation-field">Inspection outcome
            <select ref={outcomeField} required value={selectedOutcome} aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'investigation-status-error' : undefined}
              onChange={event => { setSelectedOutcome(event.target.value as InspectionOutcome | ''); setError(undefined); }}>
              <option value="">Choose an outcome</option>
              {inspectionOutcomes.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>}
          {error && <p id="investigation-status-error" className="investigation-error" role="alert">{error}</p>}
          <div className="handling-dialog-actions">
            <button type="button" className="quiet-button" autoFocus onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="action-button">{confirmation?.confirm}</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
