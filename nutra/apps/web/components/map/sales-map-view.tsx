'use client';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import type { SalesMap } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { STATUS_COLOR, type GlobePoint, type MapFilter } from './sales-globe';

const SalesGlobe = dynamic(() => import('./sales-globe').then((m) => m.SalesGlobe), {
  ssr: false, loading: () => <div className="grid h-full place-items-center text-sm text-white/50">Carregando o globo…</div>,
});

const FILTERS: { key: MapFilter; label: string; color?: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'delivered', label: 'Entregues', color: STATUS_COLOR.delivered },
  { key: 'transit', label: 'A caminho', color: STATUS_COLOR.transit },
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

export function SalesMapView({ data }: { data: SalesMap }) {
  const [filter, setFilter] = useState<MapFilter>('all');
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [spin, setSpin] = useState(false);
  const [sort, setSort] = useState<Sort>('orders');
  const [view, setView] = useState<'cities' | 'states'>('cities');

  const points: GlobePoint[] = data.points;
  /** Centro de cada cidade no globo (média dos pontos dela, pesada pelos pedidos). */
  const cityCenter = useMemo(() => {
    const acc = new Map<string, { lat: number; lng: number; w: number }>();
    for (const p of points) {
      const k = placeKey(p.city, p.state); const a = acc.get(k) ?? { lat: 0, lng: 0, w: 0 };
      a.lat += p.lat * p.orders; a.lng += p.lng * p.orders; a.w += p.orders; acc.set(k, a);
    }
    return new Map([...acc].map(([k, a]) => [k, { lat: a.lat / a.w, lng: a.lng / a.w }]));
  }, [points]);

  const cities = useMemo(() => {
    const rows = data.cities.map((c) => ({ ...c, rate: frustration(c.delivered, c.frustrated) }));
    return rows.sort((a, b) => sort === 'orders' ? b.orders - a.orders || b.cents - a.cents
      : sort === 'cents' ? b.cents - a.cents
      : (b.rate ?? -1) - (a.rate ?? -1) || b.frustrated - a.frustrated);
  }, [data.cities, sort]);

  const t = data.totals;
  const sel = selected !== null ? points[selected] : null;
  const hov = hover !== null && hover !== selected ? points[hover] : null;
  const goTo = (city: string, state: string) => {
    const c = cityCenter.get(placeKey(city, state)); if (!c) return;
    setSpin(false); setFocus({ ...c, key: Date.now() });
    const i = points.findIndex((p) => p.city === city && p.state === state);
    setSelected(i >= 0 ? i : null);
  };
  const maxState = Math.max(1, ...data.states.map((s) => s.orders));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="card !p-4"><p className="text-xs text-forest-500">Pedidos enviados</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.orders}</p><p className="text-[11px] text-forest-400">{formatBRL(t.cents)}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.delivered }} />Entregues</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.delivered}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.transit }} />A caminho</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{t.transit}</p></div>
        <div className="card !p-4"><p className="flex items-center gap-1.5 text-xs text-forest-500"><i className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR.frustrated }} />Frustrados</p><p className="mt-1 text-2xl font-bold tabular-nums text-red-600">{t.frustrated}</p><p className="text-[11px] text-forest-400">{formatBRL(t.frustratedCents)} sem pagar</p></div>
        <div className="card col-span-2 !p-4 lg:col-span-1"><p className="text-xs text-forest-500">Taxa de frustração</p><p className="mt-1 text-2xl font-bold tabular-nums text-forest-900">{pct(frustration(t.delivered, t.frustrated))}</p><p className="text-[11px] text-forest-400">frustrados ÷ (entregues + frustrados)</p></div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <section className="relative overflow-hidden rounded-2xl bg-[#0F241D] shadow-lg ring-1 ring-black/5">
          <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-1.5" role="group" aria-label="Mostrar no mapa">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold backdrop-blur transition ${filter === f.key ? 'border-lime-300/70 bg-lime-300/15 text-lime-100' : 'border-white/10 bg-white/5 text-white/60 hover:text-white'}`}>
                {f.color && <i className="h-2 w-2 rounded-full" style={{ background: f.color }} />}{f.label}
              </button>
            ))}
          </div>
          <div className="absolute right-3 top-3 z-10 flex gap-1.5">
            <button type="button" onClick={() => setSpin((s) => !s)} aria-pressed={spin} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-semibold text-white/70 backdrop-blur transition hover:text-white">{spin ? 'Parar' : 'Girar'}</button>
            <button type="button" onClick={() => { setSpin(false); setFocus({ lat: -14.5, lng: -52, key: Date.now() }); }} className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-semibold text-white/70 backdrop-blur transition hover:text-white">Brasil</button>
          </div>
          <SalesGlobe points={points} filter={filter} focus={focus} autoRotate={spin} onSelect={setSelected} onHover={setHover} className="h-[440px] sm:h-[560px]" />
          {hov && (
            <div className="pointer-events-none absolute bottom-14 left-3 z-10 rounded-lg bg-black/60 px-2.5 py-1.5 text-xs text-white backdrop-blur">
              <b>{hov.city}/{hov.state}</b> · {hov.orders} pedido(s)
            </div>
          )}
          <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/45">
            <span>Arraste para girar · role ou pince para aproximar · clique num ponto para ver o local</span>
            <span>Mapa: IBGE e Natural Earth</span>
          </div>
        </section>

        <aside className="card space-y-4">
          {sel ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-forest-500">{sel.precision === 'cep' ? 'Região do CEP' : 'Cidade'}</p>
                  <h2 className="text-lg font-bold text-forest-900">{sel.city}/{sel.state}</h2>
                </div>
                <button type="button" onClick={() => setSelected(null)} className="text-xs font-semibold text-forest-500 hover:text-forest-900">Fechar</button>
              </div>
              <Split d={sel.delivered} t={sel.transit} f={sel.frustrated} />
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-forest-500">Pedidos</dt><dd className="text-xl font-bold tabular-nums">{sel.orders}</dd></div>
                <div><dt className="text-xs text-forest-500">Frustração</dt><dd className="text-xl font-bold tabular-nums">{pct(frustration(sel.delivered, sel.frustrated))}</dd></div>
                <div><dt className="text-xs" style={{ color: STATUS_COLOR.delivered }}>Entregues</dt><dd className="font-semibold tabular-nums">{sel.delivered}</dd></div>
                <div><dt className="text-xs text-amber-600">A caminho</dt><dd className="font-semibold tabular-nums">{sel.transit}</dd></div>
                <div><dt className="text-xs text-red-600">Frustrados</dt><dd className="font-semibold tabular-nums">{sel.frustrated}</dd></div>
                <div><dt className="text-xs text-forest-500">Vendido</dt><dd className="font-semibold tabular-nums">{formatBRL(data.points[selected!]!.cents)}</dd></div>
                <div><dt className="text-xs text-forest-500">Recebido</dt><dd className="font-semibold tabular-nums text-leaf-600">{formatBRL(data.points[selected!]!.receivedCents)}</dd></div>
                <div><dt className="text-xs text-forest-500">Não pago (frustrado)</dt><dd className="font-semibold tabular-nums text-red-600">{formatBRL(data.points[selected!]!.frustratedCents)}</dd></div>
              </dl>
            </div>
          ) : (
            <div className="space-y-2 text-sm text-forest-600">
              <h2 className="font-semibold text-forest-900">Como ler o mapa</h2>
              <p>Cada marcador é um local de entrega. O tamanho mostra quantos pedidos saíram dali; o anel mostra a proporção:</p>
              <ul className="space-y-1">
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR.delivered }} />Entregue</li>
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR.transit }} />A caminho (postado, em trânsito, saiu para entrega, aguardando retirada)</li>
                <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR.frustrated }} />Frustrado (não pagou, devolvido ou estornado)</li>
              </ul>
              <p className="text-xs text-forest-400">Entram os pedidos confirmados e já enviados no período. O local vem do CEP do endereço de entrega.</p>
            </div>
          )}
          {(t.pending > 0 || t.unlocatable > 0) && (
            <p className="rounded-lg bg-forest-50 px-3 py-2 text-xs text-forest-600">
              {t.pending > 0 && <>{t.pending} envio(s) ainda sendo localizados pelo CEP (o mapa se completa sozinho em alguns minutos). </>}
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
