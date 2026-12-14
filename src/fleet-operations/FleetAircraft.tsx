import type { Engine } from '../fleet';

const simulatedAircraft = [
  ['ENG-001', 'ENG-002'],
  ['ENG-003', 'ENG-004'],
  ['ENG-005', 'ENG-006'],
] as const;

export default function FleetAircraft({ engine, engines, onEngine }: {
  engine: Engine;
  engines: readonly Engine[];
  onEngine: (id: string) => void;
}) {
  const aircraft = (engine.simulation || !engine.source || engine.source === 'synthetic_training')
    ? simulatedAircraft.findIndex(pair => pair.some(id => id === engine.id)) : -1;
  if (aircraft < 0) return <p className="fo-aircraft-unavailable">Aircraft positions are unavailable for this engine.</p>;
  return <div className="fo-aircraft-plan">
    <svg viewBox="0 0 400 214" role="img" aria-label="Illustrative twin-engine aircraft viewed from above, nose up">
      <path className="fo-airframe" d="M200 8Q217 22 217 57L217 83 373 142 377 158 216 122 212 170 257 194 257 202 205 191 200 206 195 191 143 202 143 194 188 170 184 122 23 158 27 142 183 83 183 57Q183 22 200 8Z" />
      <path className="fo-airframe-detail" d="M190 36Q200 28 210 36M200 40V186M26 146L184 96M374 146L216 96M144 197L193 179M256 197L207 179" />
    </svg>
    {simulatedAircraft[aircraft].map((id, index) => {
      const available = engines.some(item => item.id === id);
      return <button className="fo-aircraft-position" data-side={index ? 'right' : 'left'} data-current={engine.id === id || undefined}
        key={id} type="button" onClick={() => onEngine(id)} disabled={!available}
        aria-label={`${index ? 'Right' : 'Left'} engine ${id}${engine.id === id ? ', selected' : ''}`}>
        <span>{id}</span>
      </button>;
    })}
    <span className="fo-aircraft-label">AC-00{aircraft + 1} · Simulation mapping</span>
  </div>;
}
