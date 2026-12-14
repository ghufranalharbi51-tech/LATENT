import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowRight, Crosshair, Maximize, Plane, Radar } from 'lucide-react';
import { engineDetailsLink } from '../detailRoutes';
import type { Engine } from '../fleet';

const engineHub = { x: 916, y: 787, width: 2048, height: 983 };
const sceneGeometry = {
  aspectRatio: engineHub.width / engineHub.height,
  '--engine-x': `${100 * engineHub.x / engineHub.width}%`,
  '--engine-y': `${100 * engineHub.y / engineHub.height}%`,
} as CSSProperties;
const cameraProperties = ['--camera-scale', '--camera-x', '--camera-y'] as const;
const overview = { '--camera-scale': '1', '--camera-x': '0%', '--camera-y': '0%' };

export default function AircraftDiagnostic({ engine, focus, onFocus }: {
  engine: Engine; focus: boolean; onFocus: (focus: boolean) => void;
}) {
  const scene = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | null>(null);
  const previous = useRef({ id: engine.id, focus });
  const [inspect, setInspect] = useState(false);

  useLayoutEffect(() => {
    const element = scene.current;
    const prior = previous.current;
    previous.current = { id: engine.id, focus };
    if (!element || (prior.id === engine.id && prior.focus === focus)) return;

    const preferences = window.matchMedia('(prefers-reduced-motion: reduce)');
    const style = getComputedStyle(element);
    const from = Object.fromEntries(cameraProperties.map(property => [property, style.getPropertyValue(property).trim()]));
    motion.current?.cancel();
    element.dataset.focused = String(focus);
    if (preferences.matches || !element.animate) return;

    const toStyle = getComputedStyle(element);
    const to = Object.fromEntries(cameraProperties.map(property => [property, toStyle.getPropertyValue(property).trim()]));
    const fleetSwitch = prior.id !== engine.id && prior.focus && focus;
    const animation = element.animate(
      fleetSwitch ? [from, { ...overview, offset: 0.43 }, to] : [from, to],
      { duration: fleetSwitch ? 820 : 520, easing: 'cubic-bezier(.24,.76,.26,1)' },
    );
    motion.current = animation;
  }, [engine.id, focus]);

  useLayoutEffect(() => {
    const preferences = window.matchMedia('(prefers-reduced-motion: reduce)');
    const cancelMotion = () => {
      if (preferences.matches) motion.current?.cancel();
    };
    preferences.addEventListener('change', cancelMotion);
    return () => {
      preferences.removeEventListener('change', cancelMotion);
      motion.current?.cancel();
    };
  }, []);

  return (
    <section className={`diagnostic-panel severity-${engine.severity}`} aria-labelledby="aircraft-title">
      <div className="diagnostic-header">
        <div>
          <p className="instrument-label"><Radar size={14} aria-hidden="true" /> Diagnostic blueprint</p>
          <h2 id="aircraft-title">Aircraft diagnostic twin</h2>
        </div>
        <div className="camera-modes" role="group" aria-label="Aircraft view">
          <button type="button" aria-pressed={!focus} onClick={() => onFocus(false)}><Maximize size={14} aria-hidden="true" /> Overview</button>
          <button type="button" aria-pressed={focus} onClick={() => onFocus(true)}><Crosshair size={14} aria-hidden="true" /> Engine focus</button>
        </div>
      </div>
      <div className="diagnostic-scene" data-focus-active={focus} ref={scene} style={sceneGeometry}>
        <div className="airframe-layer">
          <img src="./latent-aircraft.jpg" width={engineHub.width} height={engineHub.height} alt="Blueprint of a passenger aircraft with one visible engine for illustration" />
          <svg viewBox={`0 0 ${engineHub.width} ${engineHub.height}`} className="airframe-overlay" aria-hidden="true">
            <g transform={`translate(${engineHub.x} ${engineHub.y})`}>
              <ellipse className="nacelle-outline" rx="63" ry="80" transform="rotate(-13)" />
              <circle className="reticle-ring" r="24" />
              <circle className="reticle-dot" r="5" />
              <path d="M-43 0h12m62 0h12M0 -43v12m0 62v12" />
            </g>
          </svg>
        </div>
        <div className="scene-identity"><Plane size={15} aria-hidden="true" /> {engine.aircraft ?? 'Illustrative airframe'}</div>
        <div className="scene-link" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="M0 100 H24 L66 0 H100" vectorEffect="non-scaling-stroke" />
        </svg></div>
        <a className="scene-engine-tag" href={engineDetailsLink(engine)} aria-label={`Open ${engine.id} Engine Details`}>
          <span className="severity-dot" aria-hidden="true" />
          <span><strong>{engine.id}</strong><small>{engine.risk}</small></span>
          <ArrowRight size={13} aria-hidden="true" />
        </a>
        <button className="diagnostic-hotspot" type="button" aria-label={`Focus ${engine.id} on ${engine.aircraft ?? 'illustrative airframe'}`}
          aria-pressed={focus} onClick={() => onFocus(!focus)}
          onPointerEnter={() => setInspect(true)} onPointerLeave={() => setInspect(false)}
          onFocus={() => setInspect(true)} onBlur={() => setInspect(false)} />
        {inspect && <span className="scene-hint" aria-hidden="true">{focus ? 'Return to overview' : 'Focus mapped engine'}</span>}
      </div>
      <div className="diagnostic-footer">
        <span><span className="severity-dot" aria-hidden="true" /> {engine.risk} <span className="diagnostic-divider">/</span> {engine.status}</span>
        <span>{focus ? 'Engine focus' : 'Airframe overview'} · {engine.aircraft ? '1 mapped engine' : 'Illustration'}</span>
      </div>
    </section>
  );
}
