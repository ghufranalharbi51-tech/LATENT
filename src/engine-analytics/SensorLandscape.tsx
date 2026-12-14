import { useState } from 'react';
import { Search } from 'lucide-react';
import { cmapssChannels } from '../data/cmapss';
import { sensorBehaviors, type SensorBehavior } from '../data/engineAnalytics';
import WorkspacePagination from '../ui/WorkspacePagination';

const direction: Record<SensorBehavior, { label: string; mark: string }> = {
  rising: { label: 'Rising', mark: '↗' },
  falling: { label: 'Falling', mark: '↘' },
  stable: { label: 'Stable', mark: '—' },
  variable: { label: 'Variable', mark: '∼' },
  unavailable: { label: 'Insufficient data', mark: '·' },
};
const priority = ['T30', 'T50', 'P30', 'Nf', 'Nc'];
const channelsPerPage = 6;
const catalog = cmapssChannels.map((channel, index) => ({ ...channel, index })).sort((a, b) => {
  const rank = (id: string) => priority.includes(id) ? priority.indexOf(id) : priority.length;
  return rank(a.id) - rank(b.id);
});

export default function SensorLandscape({ selected, behavior, onSelect }: {
  selected: number;
  behavior: readonly SensorBehavior[];
  onSelect: (index: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SensorBehavior>();
  const [requestedPage, setRequestedPage] = useState<number>();
  const search = query.trim().toLowerCase();
  const groups = sensorBehaviors.map(kind => ({ kind, count: behavior.filter(value => value === kind).length }))
    .filter(({ kind, count }) => kind !== 'unavailable' || count > 0);
  const matched = catalog.filter(({ id, name, index }) => (!filter || behavior[index] === filter)
    && `${id} ${name}`.toLowerCase().includes(search));
  const pages = Math.ceil(matched.length / channelsPerPage);
  const selectedPage = Math.max(0, Math.floor(matched.findIndex(channel => channel.index === selected) / channelsPerPage));
  const page = Math.min(requestedPage ?? selectedPage, Math.max(0, pages - 1));

  return <aside className="analytics-landscape" aria-labelledby="analytics-landscape-title">
    <div className="analytics-landscape-heading">
      <h2 id="analytics-landscape-title">Sensor landscape</h2>
      <span>{catalog.length} channels</span>
    </div>
    <div className="analytics-distribution" aria-hidden="true">
      {groups.map(({ kind, count }) => count > 0 && <span key={kind} data-behavior={kind} style={{ flexGrow: count }} />)}
    </div>
    <div className="analytics-filters" role="group" aria-label="Filter sensors by behavior">
      {groups.map(({ kind, count }) => <button type="button" key={kind} data-behavior={kind}
        aria-pressed={filter === kind} onClick={() => { setRequestedPage(undefined); setFilter(current => current === kind ? undefined : kind); }}>
        <span>{count} <span aria-hidden="true">{direction[kind].mark}</span></span> {direction[kind].label}
      </button>)}
    </div>
    <div className="analytics-search">
      <label htmlFor="analytics-sensor-search" className="screen-reader-only">Find a sensor</label>
      <Search size={18} aria-hidden="true" />
      <input type="search" id="analytics-sensor-search" placeholder="Find a sensor…" value={query}
        onChange={event => { setRequestedPage(undefined); setQuery(event.target.value); }} />
    </div>
    <div className="analytics-sensor-list">
      {matched.length > 0 ? <ul aria-label="Sensor channels">
        {matched.slice(page * channelsPerPage, (page + 1) * channelsPerPage).map(({ id, name, index }) => <li key={id}>
          <button type="button"
            aria-pressed={index === selected} data-channel={id} onClick={() => onSelect(index)}>
            <span><strong>{id}</strong><small>{name}</small></span>
            <span className="analytics-direction" data-behavior={behavior[index]}>
              <span aria-hidden="true">{direction[behavior[index]].mark}</span>
              <span className="screen-reader-only">{direction[behavior[index]].label}</span>
            </span>
          </button>
        </li>)}
      </ul> : <p>No channels match your search.</p>}
    </div>
    <div className="analytics-list-status">
      <span role="status">{matched.length === catalog.length ? 'All channels' : `${matched.length} of ${catalog.length} channels`}</span>
      {(query || filter) && <button type="button" onClick={() => { setQuery(''); setFilter(undefined); setRequestedPage(undefined); }}>Clear filters</button>}
    </div>
    <WorkspacePagination label="Sensor pages" page={page} pages={pages} onChange={setRequestedPage} />
  </aside>;
}
