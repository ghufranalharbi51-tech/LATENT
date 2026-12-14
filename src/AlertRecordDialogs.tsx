import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { evidenceLink, type EvidenceRecord } from './detailRoutes';
import type { AlertEngine } from './fleet';
import { inspectionOutcomes, type InspectionOutcome } from './alert-investigation/model';

type ReferenceDialogProps = {
  variant: 'outcome' | 'case' | 'engineer';
  title: string;
  eyebrow?: string;
  children: (close: () => void) => ReactNode;
  onClose: () => void;
};

function ReferenceDialog({ variant, title, eyebrow, children, onClose }: ReferenceDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = () => dialog.current?.close();

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    heading.current?.focus();
  }, [title]);

  return (
    <dialog ref={dialog} className={`alert-reference-dialog alert-${variant}-dialog`} aria-labelledby={id} onClose={onClose}>
      <button className="close-button alert-reference-close" type="button" aria-label="Close dialog" onClick={close}><X size={15} /></button>
      {eyebrow && <p className="alert-dialog-eyebrow">{eyebrow}</p>}
      <h2 id={id} tabIndex={-1} ref={heading}>{title}</h2>
      {children(close)}
    </dialog>
  );
}

export function InspectionOutcomeDialog({ item, onClose, onRecord }: {
  item: AlertEngine;
  onClose: () => void;
  onRecord: (outcome: InspectionOutcome) => string | undefined;
}) {
  const [outcome, setOutcome] = useState<InspectionOutcome>();
  const [error, setError] = useState<string>();

  return (
    <ReferenceDialog variant="outcome" title={outcome ? 'Inspection outcome preview' : 'Record inspection outcome'} onClose={onClose}>
      {close => (
        <>
          <p className="inspection-ids">{item.alert.id} <span>/</span> {item.id}</p>
          {outcome ? (
            <>
              <p className="inspection-selected">Outcome: {outcome}</p>
              <p className="inspection-note">Review session only · Not saved to a database</p>
              {error && <p className="investigation-error" role="alert">{error}</p>}
              <div className="investigation-outcome-actions">
                <button className="quiet-button" type="button" onClick={() => { setOutcome(undefined); setError(undefined); }}>Change choice</button>
                <button className="action-button reference-action" type="button" onClick={() => {
                  const issue = onRecord(outcome);
                  if (issue) setError(issue);
                  else close();
                }}>Record outcome</button>
              </div>
            </>
          ) : (
            <>
              <p className="inspection-question">What did the inspection confirm?</p>
              <div className="inspection-choices">
                {inspectionOutcomes.map(option => <button key={option} type="button" onClick={() => setOutcome(option)}>{option}</button>)}
              </div>
              <p className="inspection-note">Example only · No live case storage</p>
            </>
          )}
        </>
      )}
    </ReferenceDialog>
  );
}

export function CaseRecordDialog({ record, onClose }: { record: EvidenceRecord; onClose: () => void }) {
  return (
    <ReferenceDialog variant="case" title={record.id} eyebrow="Alert record / Sample" onClose={onClose}>
      {close => (
        <>
          <dl>
            <div><dt>Engine</dt><dd>{record.engine.id}</dd></div>
            <div><dt>Recorded</dt><dd>{record.date}</dd></div>
            <div><dt>Priority</dt><dd>{record.priority.toUpperCase()}</dd></div>
            <div><dt>Recorded Outcome</dt><dd className={record.priority === 'Low' ? 'outcome-low' : 'outcome-medium'}>{record.outcome}</dd></div>
            <div><dt>Handled By</dt><dd>{record.engineer.name}</dd></div>
          </dl>
          <a className="case-evidence-link" href={evidenceLink(record)} onClick={close}>
            No sensor trend data <span>·</span> View unavailable-data state <ArrowRight size={12} aria-hidden="true" />
          </a>
        </>
      )}
    </ReferenceDialog>
  );
}

export function EngineerDialog({ record, onClose }: { record: EvidenceRecord; onClose: () => void }) {
  return (
    <ReferenceDialog variant="engineer" title={record.engineer.name} eyebrow="Handled by" onClose={onClose}>
      {() => (
        <>
          <dl>
            <div><dt>Employee ID</dt><dd>{record.engineer.employeeId}</dd></div>
            <div><dt>Work email</dt><dd>{record.engineer.email}</dd></div>
          </dl>
          <p className="inspection-note">Authorized maintenance staff · sample data</p>
        </>
      )}
    </ReferenceDialog>
  );
}
