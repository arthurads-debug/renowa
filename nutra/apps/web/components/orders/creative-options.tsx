import type { Creative } from '@nutra/domain';

/** Opções de criativo agrupadas por campanha. Mantém na lista o que já está escolhido, mesmo se a campanha saiu dos relatórios. */
export function CreativeOptions({ list, current }: { list: Creative[]; current?: Creative | null }) {
  const all = current && !list.some((c) => c.key === current.key) ? [current, ...list] : list;
  const groups = new Map<string, Creative[]>();
  for (const c of all) groups.set(c.campaign, [...(groups.get(c.campaign) ?? []), c]);
  return (
    <>
      <option value="">Não sei / não veio de anúncio</option>
      {[...groups].map(([campaign, items]) => (
        <optgroup key={campaign} label={campaign}>
          {items.map((c) => <option key={c.key} value={c.key}>{c.ad}{c.adset ? ` · ${c.adset}` : ''}</option>)}
        </optgroup>))}
    </>
  );
}
