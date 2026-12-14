import { useLayoutEffect, useRef, useState } from 'react';
import { Plane, X } from 'lucide-react';
import { fleet, type Engine } from '../fleet';
import AircraftDiagnostic from './AircraftDiagnostic';

export default function AircraftDialog({ engine, engines = fleet, onSelect, onClose }: {
  engine: Engine; engines?: readonly Engine[]; onSelect: (engine: Engine) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [focused, setFocused] = useState(false);

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  return <dialog className="phase4-aircraft-dialog" ref={dialog} onClose={onClose} aria-labelledby="aircraft-dialog-title">
    <header className="ei-modal-head">
      <h2 id="aircraft-dialog-title">Aircraft View</h2>
      <button type="button" className="ei-icon" aria-label="Close Aircraft View" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
    </header>
    <AircraftDiagnostic engine={engine} focus={focused} onFocus={setFocused} />
    <div className="fleet-grid" role="group" aria-label="Choose aircraft">
      {engines.map(item => (
        <button className={`fleet-selection severity-${item.severity}`} key={item.id} type="button"
          aria-pressed={engine.id === item.id} onClick={() => {
            onSelect(item);
            setFocused(true);
          }}>
          <span className="fleet-icon"><Plane size={19} aria-hidden="true" /></span>
          <span className="fleet-identity"><strong>{item.aircraft ?? item.id}</strong><small>{item.aircraft ? item.id : 'Illustrative airframe'}</small></span>
          <span className="fleet-selection-risk"><span className="severity-dot" aria-hidden="true" /> {item.risk}</span>
        </button>
      ))}
    </div>
  </dialog>;
}
