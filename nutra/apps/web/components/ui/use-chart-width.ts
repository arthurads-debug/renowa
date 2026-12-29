import { useEffect, useState, type RefObject } from 'react';

/** Largura real do gráfico em SVG: no celular o desenho e o texto não encolhem junto com a tela. */
export function useChartWidth(ref: RefObject<SVGSVGElement | null>, initial: number) {
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const o = new ResizeObserver(() => setWidth(Math.max(240, Math.round(el.clientWidth))));
    o.observe(el);
    return () => o.disconnect();
  }, [ref]);
  return width;
}
