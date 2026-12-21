'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/** Escreve em cada célula de tabela (.table) o nome da coluna (data-label), tirado do cabeçalho.
 *  No celular o CSS mostra cada linha como um cartão, com "Coluna: valor" (ver globals.css). */
function label(root: ParentNode) {
  for (const table of root.querySelectorAll<HTMLTableElement>('table.table, table.table-cards')) {
    const head = table.tHead?.rows[table.tHead.rows.length - 1];
    if (!head) continue;
    const names: string[] = [];
    for (const th of Array.from(head.cells)) for (let i = 0; i < (th.colSpan || 1); i++) names.push((th.textContent ?? '').trim());
    for (const body of [...Array.from(table.tBodies), ...(table.tFoot ? [table.tFoot] : [])]) {
      for (const tr of Array.from(body.rows)) {
        let col = 0;
        for (const td of Array.from(tr.cells)) {
          const name = td.colSpan > 1 ? '' : (names[col] ?? '');
          if (td.getAttribute('data-label') !== name) td.setAttribute('data-label', name);
          col += td.colSpan || 1;
        }
      }
    }
  }
}

export function TableLabels() {
  const path = usePathname();
  useEffect(() => {
    label(document);
    let queued = false;
    const obs = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; label(document); });
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [path]);
  return null;
}
