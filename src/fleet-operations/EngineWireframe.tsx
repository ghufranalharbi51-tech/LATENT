import { useId } from 'react';

const engineArtwork = new URL('../dashboard/engine-xray.webp', import.meta.url).href;

// The clipped source blueprint omits its embedded frame and decorative data.
export default function EngineWireframe({ alertHref, region, severity }: {
  alertHref?: string;
  region?: 'exhaust' | 'whole-engine';
  severity?: 'high' | 'medium' | 'low';
}) {
  const id = useId().replace(/:/g, '');
  const outline = `${id}-outline`;
  const ink = `${id}-ink`;
  const emphasis = `${id}-emphasis`;
  const title = `${id}-title`;
  const desc = `${id}-desc`;
  return <svg className="fo-blueprint-drawing fo-engine-wireframe"
    viewBox="65 180 1360 685" preserveAspectRatio="xMidYMid meet"
    role={region ? 'group' : 'img'} aria-labelledby={`${title} ${desc}`}>
    <title id={title}>Illustrative turbofan wireframe</title>
    <desc id={desc}>Engine orientation artwork. Highlighted regions illustrate measurements without identifying a failed component.</desc>
    <defs>
      <clipPath id={outline} clipPathUnits="userSpaceOnUse">
        <path d="M82 532 C78 375 145 250 250 217 L328 193 Q387 190 465 206 L570 222 711 231 715 292 805 318 877 355 976 354 1069 378 1174 410 1300 442 Q1385 466 1389 520 Q1390 584 1347 620 L1195 658 1085 694 976 709 866 748 767 798 648 829 500 851 354 855 Q234 855 161 761 Q82 672 82 532 Z"/>
      </clipPath>
      <filter id={ink} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="0 .35 .12 0 0  0 .83 .10 0 0  0 .15 .92 0 0  0 0 0 1 0"/>
      </filter>
      {region === 'exhaust' && <radialGradient id={emphasis} className="fo-measurement-region" data-severity={severity}>
        <stop className="fo-highlight-center" /><stop offset="1" stopColor="transparent" />
      </radialGradient>}
    </defs>
    <image className="fo-engine-artwork" href={engineArtwork} x="0" y="0" width="1448" height="1086"
      preserveAspectRatio="xMidYMid meet" clipPath={`url(#${outline})`} filter={`url(#${ink})`} />
    {region && alertHref ? (
      <a className="fo-measurement-region" href={alertHref} data-severity={severity}
        aria-label={region === 'exhaust' ? 'Investigate EGT alert, illustrative exhaust gas path' : 'Investigate vibration alert, whole-engine measurement'}>
        {region === 'exhaust' ? <>
          <ellipse cx="1090" cy="541" rx="184" ry="164" fill={`url(#${emphasis})`} clipPath={`url(#${outline})`} />
          <path className="fo-alert-bridge" d="M1090 541 1230 385H1425" vectorEffect="non-scaling-stroke" />
          <circle cx="1090" cy="541" r="40" fill="transparent" />
          <circle className="fo-region-dot" cx="1090" cy="541" r="15" vectorEffect="non-scaling-stroke" />
        </> : <>
          <path className="fo-vibration-bracket" d="M105 747v53h215m68 0h722m65 0h164v-42" vectorEffect="non-scaling-stroke" />
          <path className="fo-alert-bridge" d="M1340 759V520l85-82" vectorEffect="non-scaling-stroke" />
          <rect x="510" y="764" width="570" height="72" fill="transparent" />
        </>}
      </a>
    ) : alertHref && <path className="fo-alert-bridge fo-bridge-neutral" d="M1392 505H1425" aria-hidden="true" vectorEffect="non-scaling-stroke" />}
  </svg>;
}
