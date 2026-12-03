/** Gráfico de barras em SVG puro (renderizado no servidor, animado por CSS). */
export function Bars({ data, height = 160, format = (v: number) => String(v), label = (i: number) => String(i) }: {
  data: number[]; height?: number; format?: (v: number) => string; label?: (i: number) => string;
}) {
  const max = Math.max(1, ...data);
  const w = 100 / Math.max(1, data.length);
  return (
    <div>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="h-40 w-full overflow-visible" role="img" aria-label="Gráfico de barras">
        <defs>
          <linearGradient id="bar-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9EDC5E" /><stop offset="1" stopColor="#377A41" /></linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2="100" y1={height * f} y2={height * f} stroke="#D6E4DD" strokeWidth=".3" strokeDasharray="1 1" vectorEffect="non-scaling-stroke" />)}
        {data.map((v, i) => {
          const h = (v / max) * (height - 4);
          return (
            <rect key={i} x={i * w + w * 0.15} width={w * 0.7} y={height - h} height={Math.max(h, v > 0 ? 1.5 : 0.6)} rx={0.8}
              fill={v > 0 ? 'url(#bar-g)' : '#D6E4DD'} className="origin-bottom animate-barUp" style={{ animationDelay: `${i * 18}ms`, transformBox: 'fill-box' }}>
              <title>{`${label(i)}: ${format(v)}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="mt-2 flex justify-between text-[10px] text-forest-300"><span>{label(0)}</span><span>{label(Math.floor((data.length - 1) / 2))}</span><span>{label(data.length - 1)}</span></div>
    </div>
  );
}

/** Barra horizontal de progresso. */
export function Progress({ value, max }: { value: number; max: number }) {
  const p = Math.min(100, Math.round((value / Math.max(1, max)) * 100));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-forest-50">
      <div className={`h-full origin-left animate-grow rounded-full ${p >= 100 ? 'bg-gradient-to-r from-leaf-500 to-lime-300 shadow-[0_0_12px_#9EDC5E]' : 'bg-gradient-to-r from-leaf-400 to-lime-300'}`} style={{ width: `${p}%` }} />
    </div>
  );
}
