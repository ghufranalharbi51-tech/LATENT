import { useMemo, useState, type Ref } from 'react';
import { ArrowLeft, ChevronDown, Search } from 'lucide-react';
import { alertDetailsLink, historyLink } from './detailRoutes';
import { completedExperience, resolveProfileArchiveScope } from './engineer-profile/experience';
import type { AlertEngine } from './fleet';
import type { OperationalProfile } from '../shared/identity-contract';
import { workspaceContext } from './workspaceData';
import { experienceCategories } from './engineer-profile/experience';
import ArchiveFile, { ArchiveStatus, archiveDate } from './investigation-archive/ArchiveFile';
import { alertSignalLabels, archiveStatusLabels, describeMatch, emptyFilters, findArchiveCases, matchArchiveCase, symptomLabels,
  type ArchiveFilters, type ArchiveRecord, type ArchiveSort } from './investigation-archive/archive';
import { archiveContext, buildArchive, type ReviewInvestigations } from './investigation-archive/records';
import WorkspacePagination from './ui/WorkspacePagination';
import './investigation-archive/archive.css';

const casesPerPage = 4;

function archiveCaseLink(context: AlertEngine | undefined, currentQuery: URLSearchParams, recordId: string, full = false) {
  const query = new URLSearchParams(currentQuery);
  query.set('case', recordId);
  if (full) query.set('view', 'full');
  else query.delete('view');
  return `${historyLink(context)}?${query}`;
}

type Props = {
  currentAlert?: AlertEngine;
  connectedRecords?: readonly ArchiveRecord[];
  operationalStaff?: OperationalProfile;
  hiddenEngine?: string;
  similar?: boolean;
  investigations: ReviewInvestigations;
  routeHash: string;
  headingRef: Ref<HTMLHeadingElement>;
};

export default function AlertHistory({ currentAlert, similar = false, investigations, routeHash, headingRef, connectedRecords, operationalStaff, hiddenEngine }: Props) {
  const connected = Boolean(connectedRecords);
  const signalLabels = connected ? alertSignalLabels : symptomLabels;
  const [filters, setFilters] = useState<ArchiveFilters>(emptyFilters);
  const [showLegacy, setShowLegacy] = useState(false);
  const [draft, setDraft] = useState('');
  const [sort, setSort] = useState<ArchiveSort>();
  const [selection, setSelection] = useState<{ route: string; id: string }>();
  const [paging, setPaging] = useState<{ route: string; index: number }>();
  const params = new URLSearchParams(routeHash.split('?', 2)[1]);
  const caseId = params.get('case');
  const full = params.get('view') === 'full';
  const archive = useMemo(() => connectedRecords ?? buildArchive(investigations), [investigations, connectedRecords]);
  const profileScope = connectedRecords ? (operationalStaff && operationalStaff.staffId === params.get('engineer')
    ? { engineer: { id: operationalStaff.staffId, name: operationalStaff.name }, category: experienceCategories.find(entry => entry.id === params.get('category')),
      returnHref: '#engineer-profile' } : undefined) : resolveProfileArchiveScope(params);
  const visibleArchive = showLegacy && !profileScope ? archive : archive.filter(record =>
    record.engineId !== hiddenEngine || (!profileScope && (record.id === caseId || currentAlert?.id === hiddenEngine)));
  const hasLegacy = Boolean(hiddenEngine && archive.some(item => item.engineId === hiddenEngine));
  const records = profileScope ? completedExperience(visibleArchive, profileScope.engineer.id)
    .filter(entry => !profileScope.category || entry.category === profileScope.category.id).map(entry => entry.record) : visibleArchive;
  const context = similar && currentAlert ? (currentAlert.record ? workspaceContext(currentAlert.record) : archiveContext(currentAlert)) : undefined;
  const matchingRecords = similar && !context ? [] : records;
  const order = sort === 'relevance' && !similar ? 'newest' : sort ?? (similar ? 'relevance' : 'newest');
  const entries = findArchiveCases(matchingRecords, filters, order, context);
  const preferredId = selection?.route === routeHash ? selection.id : caseId;
  const pages = Math.ceil(entries.length / casesPerPage);
  const preferredPage = Math.max(0, Math.floor(entries.findIndex(entry => entry.record.id === preferredId) / casesPerPage));
  const page = Math.min(paging?.route === routeHash ? paging.index : preferredPage, Math.max(0, pages - 1));
  const visibleEntries = entries.slice(page * casesPerPage, (page + 1) * casesPerPage);
  const selected = visibleEntries.find(entry => entry.record.id === preferredId) ?? visibleEntries[0];
  const fullRecord = full ? matchingRecords.find(record => record.id === caseId) : undefined;
  const fullMatch = fullRecord && context && matchArchiveCase(fullRecord, context);
  const engines = [...new Set(records.map(record => record.engineId))].sort();
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const reversedDates = filters.from && filters.to && filters.from > filters.to;

  function updateFilter(key: keyof ArchiveFilters, value: string) {
    setPaging(undefined);
    setFilters(current => ({ ...current, [key]: value }));
  }

  function clearFilters() {
    setPaging(undefined);
    setFilters(emptyFilters);
    setDraft('');
  }

  const controls = <ArchiveFilterControls values={filters} engines={engines} onChange={updateFilter}
    clearFilters={clearFilters} showingAll={activeFilters === 0} related={similar} connected={connected} />;

  return <div className="archive-workspace" data-related={similar || undefined} data-connected={connected || undefined}>
    <div className="archive-heading">
      <h1 ref={headingRef} tabIndex={-1}>Investigation Archive</h1>
      {full ? <a className="archive-text-link" href={caseId ? archiveCaseLink(currentAlert, params, caseId) : historyLink(currentAlert)}>
        <ArrowLeft size={15} aria-hidden="true" /> Back to archive
      </a> : profileScope ? <a className="archive-text-link" href={profileScope.returnHref}>
        <ArrowLeft size={15} aria-hidden="true" /> Back to profile
      </a> : currentAlert && <a className="archive-text-link archive-return" href={alertDetailsLink(currentAlert)}>
        <ArrowLeft size={15} aria-hidden="true" /> Back to {currentAlert.alert.id}
      </a>}
    </div>
    {full ? (fullRecord ? <ArchiveFile key={fullRecord.id} entry={{ record: fullRecord, match: fullMatch }}
      full detailHref={routeHash} /> : <section className="archive-empty" aria-label="Investigation file unavailable">
      <h2>Investigation file unavailable</h2><p>This record is unavailable in the current archive.</p>
    </section>) : <>
      {profileScope && <section className="archive-context" aria-label="Engineer investigation history">
        <div><p>Investigation experience</p><strong>{profileScope.engineer.name} · {profileScope.category?.label ?? 'All categories'}</strong></div>
        <a className="archive-clear-context" href={historyLink(currentAlert)}>Clear profile filter <span aria-hidden="true">×</span></a>
      </section>}
      {context && <section className="archive-context" aria-label="Related alert context">
        <div><p>Related to {context.alertId} · {context.engineId}</p><strong>{context.title}</strong></div>
        <ul aria-label={connected ? 'Source alert signals' : 'Source alert symptoms'}>
          {context.symptoms.map(symptom => <li key={symptom}>{signalLabels[symptom]}</li>)}
        </ul>
        <a className="archive-clear-context" href={historyLink(currentAlert)}>Clear context <span aria-hidden="true">×</span></a>
      </section>}
      {hasLegacy && !profileScope && <label className="archive-legacy"><input type="checkbox" checked={showLegacy} onChange={event => { setShowLegacy(event.target.checked); setPaging(undefined); }} /> Include legacy workflow exercises</label>}
      <form className="archive-search" role="search" onSubmit={event => {
        event.preventDefault();
        updateFilter('query', draft.trim());
      }}>
        <Search size={22} aria-hidden="true" />
        <input id="archive-search" type="search" value={draft} onChange={event => {
          setDraft(event.target.value);
          if (!event.target.value) updateFilter('query', '');
        }} aria-label={similar ? 'Search within related investigations' : 'Search investigations'}
          placeholder={similar ? 'Search within related investigations…' : 'Search investigations, engines, symptoms or engineers…'} />
        <button type="submit">Search</button>
      </form>
      <div className="archive-toolbar">
        {similar ? <details className="archive-related-filters">
          <summary>Filters{activeFilters > 0 && ` · ${activeFilters} active`} <ChevronDown size={14} aria-hidden="true" /></summary>
          {controls}
        </details> : controls}
        <label className="archive-sort">
          <span className="screen-reader-only">Sort investigations</span>
          <select value={order} onChange={event => { setPaging(undefined); setSort(event.target.value as ArchiveSort); }}>
            {similar && <option value="relevance">Relevance</option>}
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
      </div>
      <div className="archive-content">
        <div className="archive-index" aria-labelledby="archive-index-title">
          <h2 id="archive-index-title">{similar ? 'Related cases' : 'Case index'}</h2>
          <p className="archive-result-count" role="status">{entries.length} {entries.length === 1 ? 'case' : 'cases'}</p>
          {selected && <ol className="archive-case-list" start={page * casesPerPage + 1} aria-label="Available investigations">
            {visibleEntries.map(({ record, match }) => <li key={record.id} data-current={record.id === selected.record.id || undefined}>
              <button type="button" className="archive-case" aria-controls="archive-selected-file"
                aria-pressed={record.id === selected.record.id} data-case-id={record.id}
                onClick={() => setSelection({ route: routeHash, id: record.id })}>
                <span className="archive-case-meta"><span>{record.alertId} · {record.engineId}</span>
                  <time dateTime={record.date}>{archiveDate(record.date)}</time></span>
                <strong>{record.title}</strong>
                {match && <span className="archive-case-match">{describeMatch(match, connected)}</span>}
                <span className="archive-case-status"><ArchiveStatus status={record.status} />
                  {record.source.kind === 'review-completion' && <span className="archive-review-label">Review session</span>}
                </span>
              </button>
            </li>)}
          </ol>}
          <WorkspacePagination label="Archive pages" page={page} pages={pages}
            onChange={index => setPaging({ route: routeHash, index })} />
        </div>
        {selected ? <ArchiveFile key={selected.record.id} entry={selected}
          detailHref={archiveCaseLink(currentAlert, params, selected.record.id, true)} />
          : <section className="archive-empty" role="region" aria-labelledby="archive-empty-title">
            <h2 id="archive-empty-title">{reversedDates ? 'Check the date range' : similar ? 'No matching cases' : 'No matching investigations'}</h2>
            <p>{reversedDates ? 'Choose a start date on or before the end date.'
              : similar && !activeFilters ? (connected ? 'The archive has no closed investigation with a matching alert signal.' : 'The archive has no historical case with a documented symptom in common with this alert.')
              : profileScope && !activeFilters ? 'This profile has no completed cases in the selected category.'
              : 'Try another search or clear the filters.'}</p>
            {activeFilters > 0 && <button type="button" className="quiet-button" onClick={clearFilters}>Clear filters</button>}
          </section>}
      </div>
      <p className="archive-provenance">{connectedRecords ? (similar ? 'Shared alert signals do not establish an identical fault.' : 'Read-only records from the authorized dataset.') : similar
        ? 'Illustrative and review-session records · Similar symptoms do not establish an identical fault.'
        : 'Illustrative archive records and current review-session activity.'}</p>
    </>}
  </div>;
}

function ArchiveFilterControls({ values, engines, onChange, clearFilters, showingAll, related, connected }: {
  values: ArchiveFilters;
  engines: readonly string[];
  onChange: (key: keyof ArchiveFilters, value: string) => void;
  clearFilters: () => void;
  showingAll: boolean;
  related: boolean;
  connected?: boolean;
}) {
  return <div className="archive-filters" aria-label="Archive filters" role="group">
    <button type="button" className="archive-reset" aria-pressed={showingAll} onClick={clearFilters}>{related ? 'All related' : 'All cases'}</button>
    <select aria-label="Filter by engine" value={values.engine} onChange={event => onChange('engine', event.target.value)}>
      <option value="">Engine</option>
      {engines.map(engine => <option key={engine}>{engine}</option>)}
    </select>
    <select aria-label="Filter by alert type" value={values.type} onChange={event => onChange('type', event.target.value)}>
      <option value="">Alert type</option>
      {Object.entries(connected ? alertSignalLabels : symptomLabels).filter(([key]) => connected || key === 'egt' || key === 'vibration')
        .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
    <select aria-label="Filter by investigation status" value={values.status} onChange={event => onChange('status', event.target.value)}>
      <option value="">Status</option>
      {Object.entries(archiveStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
    <details className="archive-date-filter">
      <summary>Date range{(values.from || values.to) && ' · Set'} <ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="archive-date-inputs">
        <label>From <input type="date" aria-label="Start date" value={values.from} onChange={event => onChange('from', event.target.value)} /></label>
        <label>To <input type="date" aria-label="End date" value={values.to} onChange={event => onChange('to', event.target.value)} /></label>
      </div>
    </details>
  </div>;
}
