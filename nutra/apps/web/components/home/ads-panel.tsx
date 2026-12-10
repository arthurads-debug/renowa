'use client';
import { useMemo, useState } from 'react';
import type { AdCampaignPanelRow } from '@nutra/domain';

/**
 * Painel inicial: conversas e pedidos por hora (período de um dia) e a tabela de campanhas da Meta
 * no estilo UTMify. Números vêm prontos do servidor (centavos inteiros); aqui só divide e formata.
 */
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const int = (v: number) => Math.round(v).toLocaleString('pt-BR');
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
const div = (a: number, b: number) => (b > 0 ? a / b : null);
const money = (v: number | null) => (v === null ? '—' : brl(Math.round(v)));

/** Barras por hora: conversas (verde claro) e pedidos (verde escuro). */
export function HourChart({ hours }: { hours: { h: number; conversations: number; orders: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = hours.reduce((a, h) => a + h.conversations + h.orders, 0);
  if (total === 0) return <p className="grid h-[240px] place-items-center text-sm text-forest-400">Ainda sem pedidos ou conversas neste dia.</p>;
  const max = Math.max(1, ...hours.map((h) => Math.max(h.conversations, h.orders)));
  const h = hover !== null ? hours[hover] : null;
  return (
    <div className="relative">
      <div className="flex h-[220px] items-end gap-[3px]" onPointerLeave={() => setHover(null)}>
        {hours.map((x, i) => (
          <div key={x.h} className="flex h-full flex-1 items-end gap-px" onPointerEnter={() => setHover(i)}
            aria-label={`${String(x.h).padStart(2, '0')}h: ${x.conversations} conversas, ${x.orders} pedidos`}>
            <div className="td-grow w-1/2 rounded-t-[3px] bg-lime-300" style={{ height: `${Math.max(1, (x.conversations / max) * 100)}%`, ['--d' as string]: `${x.h * 18}ms` }} />
            <div className="td-grow w-1/2 rounded-t-[3px] bg-leaf-600" style={{ height: `${Math.max(1, (x.orders / max) * 100)}%`, ['--d' as string]: `${x.h * 18 + 60}ms` }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-forest-300"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
      {h && (
        <div className="pointer-events-none absolute top-0 w-36 rounded-xl border border-forest-100 bg-white/95 px-3 py-2 text-xs shadow-soft backdrop-blur"
          style={{ left: `clamp(0px, calc(${((hover! + 0.5) / 24) * 100}% - 72px), calc(100% - 144px))` }}>
          <p className="font-semibold text-forest-900">{String(h.h).padStart(2, '0')}h</p>
          <p className="mt-1 flex justify-between text-forest-500"><span>Conversas</span><span className="tabular-nums text-forest-900">{h.conversations}</span></p>
          <p className="flex justify-between text-forest-500"><span>Pedidos</span><span className="tabular-nums text-forest-900">{h.orders}</span></p>
        </div>
      )}
    </div>
  );
}

const STATUS: Record<string, { label: string; dot: string }> = {
  ACTIVE: { label: 'Ativa', dot: 'bg-leaf-500' },
  PAUSED: { label: 'Pausada', dot: 'bg-forest-300' },
  CAMPAIGN_PAUSED: { label: 'Pausada', dot: 'bg-forest-300' },
  ADSET_PAUSED: { label: 'Conjuntos pausados', dot: 'bg-forest-300' },
  IN_PROCESS: { label: 'Em processamento', dot: 'bg-amber-400' },
  WITH_ISSUES: { label: 'Com problemas', dot: 'bg-red-500' },
  PENDING_REVIEW: { label: 'Em análise', dot: 'bg-amber-400' },
  DISAPPROVED: { label: 'Reprovada', dot: 'bg-red-500' },
  PENDING_BILLING_INFO: { label: 'Pagamento pendente', dot: 'bg-red-500' },
  ARCHIVED: { label: 'Arquivada', dot: 'bg-forest-200' },
  DELETED: { label: 'Excluída', dot: 'bg-forest-200' },
};

type SortKey = 'spend' | 'conversations' | 'cpl' | 'linkClicks' | 'ctr' | 'cpc' | 'orders' | 'roas';
const COLS: { key: SortKey | null; label: string; title?: string }[] = [
  { key: 'spend', label: 'Investido' },
  { key: 'conversations', label: 'Conversas', title: 'Conversas iniciadas que a Meta atribui à campanha' },
  { key: 'cpl', label: 'Custo/conversa' },
  { key: 'linkClicks', label: 'Cliques no link' },
  { key: 'ctr', label: 'CTR', title: 'Cliques no link ÷ impressões' },
  { key: 'cpc', label: 'CPC', title: 'Investido ÷ cliques no link' },
  { key: null, label: 'CPM', title: 'Custo por mil impressões' },
  { key: 'orders', label: 'Pedidos' },
  { key: null, label: 'Faturado' },
  { key: 'roas', label: 'ROAS' },
];

function metrics(r: AdCampaignPanelRow) {
  return {
    cpl: div(r.spendCents, r.conversations), ctr: r.linkClicks ? div(r.linkClicks, r.impressions) : null, cpc: div(r.spendCents, r.linkClicks),
    cpm: r.impressions > 0 ? (r.spendCents / r.impressions) * 1000 : null,
  };
}

export function CampaignTable({ rows }: { rows: AdCampaignPanelRow[] }) {
  const [only, setOnly] = useState(true);
  const [sort, setSort] = useState<SortKey>('spend');
  const active = rows.filter((r) => r.status === 'ACTIVE');
  const list = useMemo(() => {
    const base = only ? rows.filter((r) => r.status === 'ACTIVE') : rows;
    const v = (r: AdCampaignPanelRow) => {
      const m = metrics(r);
      switch (sort) {
        case 'spend': return r.spendCents; case 'conversations': return r.conversations; case 'linkClicks': return r.linkClicks; case 'orders': return r.orders;
        case 'cpl': return m.cpl === null ? Infinity : -m.cpl; case 'cpc': return m.cpc === null ? Infinity : -m.cpc;
        case 'ctr': return m.ctr ?? -1; case 'roas': return r.roas ?? -1;
      }
    };
    // custos (custo por conversa, CPC): o mais barato primeiro; sem valor vai para o fim
    return [...base].sort((a, b) => {
      const x = v(a), y = v(b);
      if (x === Infinity && y !== Infinity) return 1; if (y === Infinity && x !== Infinity) return -1;
      return y - x;
    });
  }, [rows, only, sort]);
  const t = list.reduce((a, r) => ({
    spendCents: a.spendCents + r.spendCents, impressions: a.impressions + r.impressions, linkClicks: a.linkClicks + r.linkClicks,
    conversations: a.conversations + r.conversations, orders: a.orders + r.orders, revenueCents: a.revenueCents + r.revenueCents,
  }), { spendCents: 0, impressions: 0, linkClicks: 0, conversations: 0, orders: 0, revenueCents: 0 });

  return (
    <section className="card td-in !p-0" style={{ ['--i' as string]: 6 }}>
      <header className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-5">
        <div>
          <h2 className="font-semibold text-forest-900">Campanhas</h2>
          <p className="text-xs text-forest-400">{active.length} ativa(s) agora · números do período escolhido</p>
        </div>
        <div className="tabs !p-0.5" role="tablist" aria-label="Mostrar">
          <button type="button" role="tab" className="tab !py-1 text-[13px]" aria-selected={only} aria-current={only ? 'page' : undefined} onClick={() => setOnly(true)}>Ativas</button>
          <button type="button" role="tab" className="tab !py-1 text-[13px]" aria-selected={!only} aria-current={!only ? 'page' : undefined} onClick={() => setOnly(false)}>Todas com gasto</button>
        </div>
      </header>
      {list.length === 0 ? (
        <p className="px-5 pb-6 text-sm text-forest-400">{only ? 'Nenhuma campanha ativa agora. Veja "Todas com gasto" para as que rodaram no período.' : 'Nenhuma campanha com gasto no período.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-sm">
            <thead className="border-y border-forest-50 bg-forest-50/50 text-left text-[11px] uppercase tracking-wide text-forest-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Campanha</th>
                {COLS.map((c) => (
                  <th key={c.label} className="px-3 py-2.5 text-right font-medium" title={c.title}>
                    {c.key ? (
                      <button type="button" onClick={() => setSort(c.key!)} className={`uppercase tracking-wide transition hover:text-forest-900 ${sort === c.key ? 'text-forest-900' : ''}`}>
                        {c.label}{sort === c.key ? ' ↓' : ''}
                      </button>
                    ) : c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-forest-50">
              {list.map((r) => {
                const m = metrics(r); const st = STATUS[r.status ?? ''] ?? { label: r.status ?? 'Sem status', dot: 'bg-forest-200' };
                return (
                  <tr key={r.id} className="transition hover:bg-forest-50/40">
                    <td className="max-w-[320px] px-5 py-3">
                      <p className="truncate font-medium text-forest-900" title={r.name}>{r.name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-forest-400"><span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />{st.label} · {r.provider === 'meta' ? 'Meta' : r.provider === 'google' ? 'Google' : r.provider}</p>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-forest-900">{brl(r.spendCents)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{int(r.conversations)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(m.cpl)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.linkClicks ? int(r.linkClicks) : '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{pct(m.ctr)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(m.cpc)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(m.cpm)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.orders}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{brl(r.revenueCents)}</td>
                    <td className={`px-3 py-3 text-right font-semibold tabular-nums ${r.roas === null ? 'text-forest-300' : r.roas < 1 ? 'text-amber-700' : 'text-leaf-600'}`}>
                      {r.roas === null ? '—' : `${r.roas.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-forest-100 bg-forest-50/40 text-sm font-semibold text-forest-900">
              <tr>
                <td className="px-5 py-3">Total ({list.length})</td>
                <td className="px-3 py-3 text-right tabular-nums">{brl(t.spendCents)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{int(t.conversations)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(div(t.spendCents, t.conversations))}</td>
                <td className="px-3 py-3 text-right tabular-nums">{t.linkClicks ? int(t.linkClicks) : '—'}</td>
                <td className="px-3 py-3 text-right tabular-nums">{pct(t.linkClicks ? div(t.linkClicks, t.impressions) : null)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(div(t.spendCents, t.linkClicks))}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(t.impressions > 0 ? (t.spendCents / t.impressions) * 1000 : null)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{t.orders}</td>
                <td className="px-3 py-3 text-right tabular-nums">{brl(t.revenueCents)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{t.spendCents > 0 ? `${(t.revenueCents / t.spendCents).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×` : '—'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
