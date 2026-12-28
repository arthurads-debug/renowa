'use client';
import { useEffect } from 'react';

const ROWS = '.tabs, .m-chips, .period-chips, .report-tabs, .seller-period';
const ACTIVE = "[aria-current='page'], [aria-current='true'], [aria-selected='true'], .bg-forest-900";

/** Celular: nas fileiras que rolam para o lado, traz a opção escolhida para a área visível. Só mexe quando a escolha muda, para não brigar com o dedo. */
export function ScrollActive() {
  useEffect(() => {
    const root = document.querySelector('main'); if (!root) return;
    const small = window.matchMedia('(max-width: 1023px)');
    const seen = new WeakMap<Element, Element>();
    let raf = 0;
    const run = () => {
      raf = 0;
      if (!small.matches) return;
      root.querySelectorAll<HTMLElement>(ROWS).forEach((row) => {
        const on = row.querySelector(ACTIVE);
        if (!on || seen.get(row) === on || !row.clientWidth) return;
        seen.set(row, on);
        const r = row.getBoundingClientRect(); const a = on.getBoundingClientRect();
        if (a.left < r.left + 16 || a.right > r.right - 16) row.scrollLeft += a.left - r.left - (r.width - a.width) / 2;
      });
    };
    const ask = () => { raf ||= requestAnimationFrame(run); };
    ask();
    const o = new MutationObserver(ask);
    o.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
    small.addEventListener('change', ask);
    return () => { o.disconnect(); small.removeEventListener('change', ask); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
