const connections = Array.from({ length: 6 }, (_, index) => index * 60);
const connection = 'M60 44V34L69 25H78';

export function AiCore({ pending }: { pending: boolean }) {
  return <div className="da-instrument da-ai-core" data-state={pending ? 'analyzing' : 'ready'}>
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle className="da-core-boundary" cx="60" cy="60" r="58" />
      <circle className="da-core-track" cx="60" cy="60" r="48" />
      <circle className="da-core-ticks" cx="60" cy="60" r="38" />
      <path className="da-core-trace" d="M60 44L74 52V68L60 76L46 68V52Z" />
      {connections.map((angle, index) => <g key={angle} transform={`rotate(${angle} 60 60)`}>
        <g className="da-core-connection" style={{ animationDelay: `${index * -.26}s` }}>
          <path className="da-core-trace" d={connection} />
          {pending && <path className="da-core-pulse" d={connection} pathLength="100" />}
          <circle className="da-core-terminal" cx="78" cy="25" r="2.2" />
        </g>
      </g>)}
      <circle className="da-core-center" cx="60" cy="60" r="7" />
      <circle className="da-core-terminal" cx="60" cy="60" r="3.4" />
    </svg>
  </div>;
}
