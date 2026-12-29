'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { MapSale, SalesMap } from '@nutra/domain';
import { FINANCIAL_STATUS, LOGISTICS_STATUS, formatBRL, formatDateTime } from '@nutra/shared';
import { UFS } from '@/lib/geo-shape';
import { PLACE_COLOR, STATUS_COLOR, type MapFilter, type MapFocus } from './sales-map-gl';

const SalesMapGL = dynamic(() => import('./sales-map-gl').then((m) => m.SalesMapGL), {
  ssr: false, loading: () => <div className="grid h-full place-items-center text-sm text-white/50">Carregando o mapa…</div>,
});

const FILTERS: { key: MapFilter; label: string; color?: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'delivered', label: 'Entregues', color: STATUS_COLOR.delivered },
  { key: 'transit', label: 'A enviar / a caminho', color: STATUS_COLOR.transit },
  { key: 'frustrated', label: 'Frustrados', color: STATUS_COLOR.frustrated },
];
type Sort = 'orders' | 'frustration' | 'cents';

/** Frustração entre os pedidos que já tiveram desfecho (entregue ou frustrado). */
const frustration = (d: number, f: number) => (d + f > 0 ? Math.round((f / (d + f)) * 100) : null);
const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
const placeKey = (city: string, state: string) => `${city}|${state}`;

function Split({ d, t, f }: { d: number; t: number; f: number }) {
  const tot = d + t + f || 1;
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-forest-50" aria-hidden>
      <span style={{ width: `${(d / tot) * 100}%`, background: STATUS_COLOR.delivered }} />
      <span style={{ width: `${(t / tot) * 100}%`, background: STATUS_COLOR.transit }} />
      <span style={{ width: `${(f / tot) * 100}%`, background: STATUS_COLOR.frustrated }} />
    </div>
  );
}

const PRECISION_LABEL: Record<MapSale['precision'], string> = {
  address: 'Ponto do endereço', street: 'Ponto na rua (sem o número exato)',
  cep: 'Local aproximado (CEP ou centro da cidade)', city: 'Local aproximado (centro da cidade)',
};
const CAT_LABEL = { delivered: 'Entregue', transit: 'A enviar / a caminho', frustrated: 'Frustrado' } as const;

export function SalesMapView({ data, sales, sold }: { data: SalesMap; sales: MapSale[]; /** siglas dos estados que já venderam, em qualquer data */ sold: string[] }) {
  const soldUfs = sold.filter((u) => UFS.has(u));
  const [filter, setFilter] = useState<MapFilter>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [sort, setSort] = useState<Sort>('orders');
  const [view, setView] = useState<'cities' | 'states'>('cities');

  const byId = useMemo(() => new Map(sales.map((s) => [s.id, s])), [sales]);
  /** Centro de cada cidade (média das vendas dela). */
  const cityCenter = useMemo(() => {
    const acc = new Map<string, { lat: number; lng: number; w: number }>();
    for (const p of sales) {
      const k = placeKey(p.city, p.state); const a = acc.get(k) ?? { lat: 0, lng: 0, w: 0 };
      a.lat += p.lat; a.lng += p.lng; a.w += 1; acc.set(k, a);
    }
    return new Map([...acc].map(([k, a]) => [k, { lat: a.lat / a.w, lng: a.lng / a.w }]));
  }, [sales]);
  const exact = useMemo(() => sales.filter((s) => s.precision === 'address' || s.precision === 'street').length, [sales]);

  const cities = useMemo(() => {
    const rows = data.cities.map((c) => ({ ...c, rate: frustration(c.delivered, c.frustrated) }));
    return rows.sort((a, b) => sort === 'orders' ? b.orders - a.orders || b.cents - a.cents
      : sort === 'cents' ? b.cents - a.cents
      : (b.rate ?? -1) - (a.rate ?? -1) || b.frustrated - a.frustrated);
  }, [data.cities, sort]);

  const t = data.totals;
  const sel = selected.map((id) => byId.get(id)).filter((x): x is MapSale => !!x);
  const goTo = (city: string, state: string) => {
    const c = cityCenter.get(placeKey(city, state)); if (!c) return;
    setFocus({ ...c, zoom: 11.5, key: Date.now() }); setSelected([]);
    if (typeof window !== 'undefined') document.getElementById('mapa')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const maxState = Math.max(1, ...data.states.map((s) => s.orders));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="card !p-4"><p className="text-xs text-forest-500">Pedidos no período</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.orders}</p><p className="text-[11px] text-forest-400">{formatBRL(t.cents)}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.delivered }} />Entregues</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.delivered}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.transit }} />A enviar / a caminho</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.transit}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.frustrated }} />Frustrados</p><p className="mt-1 text-2xl font-bold tabular-nums text-red-600">{t.frustrated}</p><p className="text-[11px] text-forest-400">{formatBRL(t.frustratedCents)} sem pagar</p></div>
        <div className="card col-span-2 !p-4 lg:col-span-1"><p className="text-xs text-forest-500">Taxa de frustração</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{pct(frustration(t.delivered, t.frustrated))}</p><p className="text-[11px] text-forest-400">frustrados ÷ (entregues + frustrados)</p></div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <section id="mapa" className="relative overflow-hidden rounded-2xl bg-[#0F241D] shadow-lg ring-1 ring-black/5">
          {/* no celular os dois grupos dividem as mesmas linhas, sem um cobrir o outro */}
          <div className="absolute inset-x-3 top-3 z-10 flex flex-wrap gap-1.5 sm:contents">
          <div className="contents sm:absolute sm:left-3 sm:top-3 sm:z-10 sm:flex sm:flex-wrap sm:gap-1.5" role="group" aria-label="Mostrar no mapa">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur transition max-sm:py-2 ${filter === f.key ? 'border-lime-300/70 bg-lime-300/15 text-lime-100' : 'border-white/10 bg-white/5 text-white/60 hover:text-white'}`}>
                {f.color && <i className="h-2 w-2 rounded-full" style={{ background: f.color }} />}{f.label}
              </button>
            ))}
          </div>
          <div className="contents sm:absolute sm:right-3 sm:top-3 sm:z-10 sm:flex sm:gap-1.5">
            <button type="button" onClick={() => setFocus({ lat: -14.5, lng: -52, zoom: 1.6, key: Date.now() })} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 max-sm:py-2 text-xs font-semibold text-white/70 backdrop-blur transition hover:text-white">Globo</button>
            <button type="button" onClick={() => setFocus({ lat: -14.5, lng: -52, zoom: 3.3, key: Date.now() })} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 max-sm:py-2 text-xs font-semibold text-white/70 backdrop-blur transition hover:text-white">Brasil</button>
          </div>
          </div>
          <SalesMapGL sales={sales} sold={soldUfs} filter={filter} focus={focus} selectedId={selected[0] ?? null} onSelect={setSelected} className="h-[480px] sm:h-[600px]" />
          {sel[0] ? (
            // no celular o painel fica abaixo do mapa: um resumo da venda aparece aqui mesmo
            <a href="#venda" className="absolute bottom-3 left-3 right-14 z-10 flex max-sm:bottom-[52px] items-center gap-2 rounded-xl bg-black/70 px-3 py-2 text-xs text-white backdrop-blur xl:hidden">
              <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[sel[0].cat] }} />
              <span className="min-w-0 flex-1 truncate"><b>Pedido #{sel[0].number}</b>{sel[0].customer ? ` · ${sel[0].customer}` : ''} · {formatBRL(sel[0].totalCents)}{sel.length > 1 ? ` · +${sel.length - 1}` : ''}</span>
              <span className="shrink-0 font-semibold text-lime-200">Detalhes ↓</span>
            </a>
          ) : (
            <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[70%] rounded-md max-sm:bottom-[52px] bg-black/45 px-2 py-1 text-[11px] text-white/60 backdrop-blur">
              <span className="mb-0.5 flex flex-wrap gap-x-3 text-white/85">
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px]" style={{ background: PLACE_COLOR.sold }} />Já vendeu ({soldUfs.length} {soldUfs.length === 1 ? 'estado' : 'estados'})</span>
                {soldUfs.length < UFS.size && <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-white/25" style={{ background: PLACE_COLOR.brazil }} />Ainda sem venda</span>}
              </span>
              <span className="sm:hidden">Toque numa venda para ver o pedido</span>
              <span className="max-sm:hidden">Arraste para mover · role ou pince para aproximar até a rua · clique numa venda para ver o pedido</span>
            </div>
          )}
        </section>

        <aside id="venda" className="card scroll-mt-4 space-y-4">
          {sel.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-forest-500">{sel.length > 1 ? `${sel.length} vendas neste ponto` : 'Venda'}</p>
                <button type="button" onClick={() => setSelected([])} className="text-xs font-semibold text-forest-500 hover:text-forest-900">Fechar</button>
              </div>
              <ul className="max-h-[520px] space-y-3 overflow-y-auto pr-1">
                {sel.map((o) => (
                  <li key={o.id} className="space-y-2 rounded-xl border border-forest-100 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link href={`/pedidos/${o.id}`} className="font-bold text-forest-900 hover:text-leaf-600">Pedido #{o.number}</Link>
                        {o.customer && <p className="truncate text-sm text-forest-700">{o.customer}</p>}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: `${STATUS_COLOR[o.cat]}22`, color: o.cat === 'transit' ? '#9A6B0A' : STATUS_COLOR[o.cat] }}>
                        <i className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[o.cat] }} />{CAT_LABEL[o.cat]}
                      </span>
                    </div>
                    <p className="text-sm text-forest-700">{o.address ?? `${o.city}/${o.state}`}</p>
                    {!o.address && <p className="text-[11px] text-forest-400">Endereço completo visível para quem tem acesso aos dados pessoais dos clientes.</p>}
                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div><dt className="text-forest-500">Valor</dt><dd className="font-semibold tabular-nums text-forest-900">{formatBRL(o.totalCents)}</dd></div>
                      <div><dt className="text-forest-500">Recebido</dt><dd className="font-semibold tabular-nums text-leaf-600">{formatBRL(o.receivedCents)}</dd></div>
                      <div><dt className="text-forest-500">Entrega</dt><dd className="font-medium">{LOGISTICS_STATUS[o.logistics as keyof typeof LOGISTICS_STATUS] ?? o.logistics}</dd></div>
                      <div><dt className="text-forest-500">Pagamento</dt><dd className="font-medium">{FINANCIAL_STATUS[o.financial as keyof typeof FINANCIAL_STATUS] ?? o.financial}</dd></div>
                      <div className="col-span-2"><dt className="text-forest-500">Agendado em</dt><dd className="font-medium">{o.confirmedAt ? formatDateTime(o.confirmedAt) : '—'}</dd></div>
                    </dl>
                    <p className="flex items-center justify-between gap-2 text-[11px] text-forest-400">
                      <span>{PRECISION_LABEL[o.precision]}</span>
                      <button type="button" onClick={() => setFocus({ lat: o.lat, lng: o.lng, zoom: 16.5, key: Date.now() })} className="font-semibold text-leaf-600 hover:underline">Ver na rua</button>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-2 text-sm text-forest-600">
              <h2 className="font-semibold text-forest-900">Como ler o mapa</h2>
              <p>Cada ponto é uma venda, na cor da situação do pedido:</p>
              <ul className="space-y-1">
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR.delivered }} />Entregue</li>
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR.transit }} />A enviar ou a caminho (aguardando envio, postado, em trânsito, saiu para entrega, aguardando retirada)</li>
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR.frustrated }} />Frustrado (não pagou, devolvido ou estornado)</li>
              </ul>
              <p>De longe, as vendas próximas viram um círculo com o total: verde quando quase todas pagam, vermelho quando muitas frustram. Aproxime para separar as vendas, até ver as ruas.</p>
              <p className="text-xs text-forest-400">Ponto com borda clara: endereço localizado na rua. Borda escura: local aproximado (CEP ou centro da cidade) enquanto o endereço é localizado.</p>
            </div>
          )}
          <p className="rounded-lg bg-forest-50 px-3 py-2 text-xs text-forest-600">
            {sales.length} venda(s) no mapa · {exact} no endereço. {sales.length > exact && <>As demais aparecem perto do CEP ou do centro da cidade até o endereço ser localizado no OpenStreetMap (até 3 por minuto, sozinho).</>}
          </p>
          {(t.pending > 0 || t.unlocatable > 0) && (
            <p className="rounded-lg bg-forest-50 px-3 py-2 text-xs text-forest-600">
              {t.pending > 0 && <>{t.pending} envio(s) ainda sem localização nem pelo CEP (o mapa se completa sozinho em alguns minutos). </>}
              {t.unlocatable > 0 && <>{t.unlocatable} com CEP e cidade não encontrados: confira o endereço no pedido.</>}
            </p>
          )}
        </aside>
      </div>

      <section className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="tabs" role="tablist">
            <button type="button" role="tab" className="tab" aria-current={view === 'cities' ? 'page' : undefined} onClick={() => setView('cities')}>Cidades</button>
            <button type="button" role="tab" className="tab" aria-current={view === 'states' ? 'page' : undefined} onClick={() => setView('states')}>Estados</button>
          </div>
          {view === 'cities' && (
            <label className="flex items-center gap-2 text-xs text-forest-500">Ordenar por
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="input !w-auto !py-1 text-xs">
                <option value="orders">Mais pedidos</option>
                <option value="frustration">Maior frustração</option>
                <option value="cents">Maior valor</option>
              </select>
            </label>
          )}
        </div>
        {data.cities.length === 0 ? <p className="py-6 text-center text-sm text-forest-400">Nenhum pedido enviado no período.</p>
          : view === 'cities' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-forest-500">
                  <th className="py-2 pr-3 font-medium">Cidade</th><th className="py-2 pr-3 text-right font-medium">Pedidos</th>
                  <th className="hidden py-2 pr-3 font-medium sm:table-cell">Situação</th><th className="py-2 pr-3 text-right font-medium">Frustração</th>
                  <th className="hidden py-2 pr-3 text-right font-medium md:table-cell">Vendido</th><th className="hidden py-2 text-right font-medium md:table-cell">Não pago</th>
                </tr></thead>
                <tbody>
                  {cities.slice(0, 50).map((c) => {
                    const can = cityCenter.has(placeKey(c.city, c.state));
                    return (
                      <tr key={placeKey(c.city, c.state)} className="border-t border-forest-50">
                        <td className="py-2 pr-3">
                          {can ? <button type="button" onClick={() => goTo(c.city, c.state)} className="font-medium text-forest-800 hover:text-leaf-600 hover:underline">{c.city}/{c.state}</button>
                            : <span className="text-forest-600" title="Ainda sem localização">{c.city}/{c.state}</span>}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">{c.orders}</td>
                        <td className="hidden w-40 py-2 pr-3 sm:table-cell"><Split d={c.delivered} t={c.transit} f={c.frustrated} /></td>
                        <td className={`py-2 pr-3 text-right tabular-nums ${c.rate !== null && c.rate >= 30 ? 'font-semibold text-red-600' : ''}`}>{pct(c.rate)}</td>
                        <td className="hidden py-2 pr-3 text-right tabular-nums md:table-cell">{formatBRL(c.cents)}</td>
                        <td className="hidden py-2 text-right tabular-nums text-red-600 md:table-cell">{c.frustratedCents ? formatBRL(c.frustratedCents) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {cities.length > 50 && <p className="mt-2 text-xs text-forest-400">Mostrando 50 de {cities.length} cidades.</p>}
            </div>
          ) : (
            <ul className="space-y-2.5">
              {data.states.map((s) => (
                <li key={s.state} className="grid grid-cols-[3rem_1fr_auto] items-center gap-3 text-sm">
                  <span className="font-semibold text-forest-800">{s.state}</span>
                  <div className="space-y-1">
                    <div className="h-2 overflow-hidden rounded-full bg-forest-50"><div className="h-full rounded-full bg-gradient-to-r from-leaf-500 to-lime-300" style={{ width: `${(s.orders / maxState) * 100}%` }} /></div>
                    <Split d={s.delivered} t={s.transit} f={s.frustrated} />
                  </div>
                  <span className="text-right tabular-nums text-forest-600">{s.orders} · {pct(frustration(s.delivered, s.frustrated))} frustr.</span>
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}
