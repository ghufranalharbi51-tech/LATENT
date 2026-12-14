import { ArrowUpRight, Ellipsis } from 'lucide-react';
import type { ReactNode } from 'react';

export function InvestigationActionMenu({ label, children }: { label: string; children: ReactNode }) {
  return <details className="investigation-action-menu" onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onClick={event => {
    const control = event.target instanceof Element && event.target.closest('a, button');
    if (!control) return;
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
  }}>
    <summary aria-label={label}><Ellipsis size={20} aria-hidden="true" /></summary>
    <div className="investigation-action-options">{children}</div>
  </details>;
}

export default function InvestigationTeamActions({ primary, caseHref }: { primary?: ReactNode; caseHref: string }) {
  const records = <a className="investigation-team-link" href={caseHref}>
    View case records <ArrowUpRight size={16} aria-hidden="true" />
  </a>;
  if (!primary) return records;
  return <div className="investigation-team-actions">
    {primary}
    <InvestigationActionMenu label="More investigation actions">{records}</InvestigationActionMenu>
  </div>;
}
