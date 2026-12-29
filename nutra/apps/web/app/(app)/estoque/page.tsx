import Link from 'next/link';
import { STOCK_KIND_LABEL, STOCK_STATUS_LABEL, STOCK_URGENCY, log123Status, stockMovements, stockOverview, type StockRow, type StockStatus } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader, Stat } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { CountForm, EntryForm, SettingsForm } from './forms';

export const metadata = { title: 'Estoque inteligente' };

const TONE: Record<StockStatus, 'ok' | 'warn' | 'bad' | 'muted' | 'info'> = {
  out: 'bad', critical: 'bad', low: 'warn', ok: 'ok', idle: 'muted', excess: 'info', untracked: 'muted',
};
const BAR: Record<StockStatus, string> = {
  out: 'bg-red-500', critical: 'bg-red-500', low: 'bg-amber-500', ok: 'bg-leaf-500', idle: 'bg-forest-300', excess: 'bg-forest-400', untracked: 'bg-forest-200',
};
const fmt = (v: number) => new Intl.NumberFormat('pt-BR').format(v);
const perDay = (v: number) => (v === 0 ? '—' : v < 1 ? `${fmt(Math.round(v * 7 * 10) / 10)}/sem` : `${fmt(Math.round(v * 10) / 10)}/dia`);
const shortDate = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', day: '2-digit', month: '2-digit' }).format(d);
const days = (d: number) => `${Math.floor(d)} dia${Math.floor(d) === 1 ? '' : 's'}`;
const coverText = (r: StockRow) => r.status === 'out' ? 'acabou' : r.daysCover === null ? 'sem vendas' : r.daysCover < 1 ? 'acaba hoje' : days(r.daysCover);

function Trend({ t }: { t: number | null }) {
  if (t === null || Math.abs(t) < 0.15) return null;
  return <span className={`ml-1 text-[11px] font-semibold ${t > 0 ? 'text-leaf-600' : 'text-forest-400'}`} title="última semana × média do mês">{t > 0 ? '▲' : '▼'} {Math.round(Math.abs(t) * 100)}%</span>;
}

function Cover({ r }: { r: StockRow }) {
  if (!r.tracked) return <span className="text-xs text-forest-300">—</span>;
  const scale = 90;
  const w = r.status === 'out' ? 0 : r.daysCover === null ? 100 : Math.min(100, (r.daysCover / scale) * 100);
  return (
    <div className="min-w-[120px]">
      <div className="relative h-1.5 overflow-hidden rounded-full bg-forest-50">
        <div className={`h-full rounded-full ${BAR[r.status]}`} style={{ width: `${Math.max(w, r.status === 'out' ? 0 : 3)}%` }} />
        <span className="absolute inset-y-0 w-px bg-forest-900/40" style={{ left: `${Math.min(100, (r.leadDays / scale) * 100)}%` }} title={`prazo do fornecedor: ${r.leadDays} dias`} />
      </div>
      <p className="mt-1 text-xs tabular-nums text-forest-500">{coverText(r)}{r.stockoutAt && r.status !== 'out' && r.daysCover !== null && r.daysCover < 365 ? ` · ${shortDate(r.stockoutAt)}` : ''}</p>
    </div>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ produto?: string }> }) {
  const ctx = await requirePermission('products.read');
  const org = ctx.org.organizationId;
  const sp = await searchParams;
  const [rows, moves, l123] = await asCurrentUser((tx) => Promise.all([stockOverview(tx, org), stockMovements(tx, org, { limit: 30 }),
    ctx.permissions.has('orders.read') || ctx.permissions.has('integrations.read') ? log123Status(tx, org) : null]));
  const from123 = new Set(l123?.hasToken ? l123.stockProducts : []);
  const canManage = ctx.permissions.has('products.manage');
  const canOrders = ctx.permissions.has('orders.read');

  const tracked = rows.filter((r) => r.tracked);
  const attention = rows.filter((r) => r.status === 'out' || r.status === 'critical' || r.status === 'low')
    .sort((a, b) => STOCK_URGENCY[a.status] - STOCK_URGENCY[b.status] || (a.daysCover ?? 1e9) - (b.daysCover ?? 1e9));
  const value = tracked.reduce((s, r) => s + r.valueCents, 0);
  const units = tracked.reduce((s, r) => s + Math.max(0, r.quantity), 0);
  const buyCents = attention.reduce((s, r) => s + r.suggestedBuy * r.costCents, 0);
  const stuck = tracked.filter((r) => r.status === 'idle' || r.status === 'excess');
  const stuckCents = stuck.reduce((s, r) => s + r.valueCents, 0);
  const outCount = rows.filter((r) => r.status === 'out').length;
  const untracked = rows.filter((r) => !r.tracked);
  const sorted = [...rows].sort((a, b) => STOCK_URGENCY[a.status] - STOCK_URGENCY[b.status] || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Logística" title="Estoque inteligente"
        description="Cada venda confirmada baixa o estoque na hora, e kits baixam cada produto da composição. Pedido cancelado e devolução que volta à prateleira repõem sozinhos.">
        <Link href="/relatorios?por=estoque" className="btn-secondary">Relatório de giro</Link>
      </PageHeader>

      {rows.length === 0 ? <EmptyState title="Nenhum produto ativo" text="Cadastre produtos em Produtos e kits para controlar o estoque." /> : (<>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Valor em estoque" value={formatBRL(value)} sub={`${fmt(units)} unidades a preço de custo`} />
          <Stat label="Precisam de reposição" value={attention.length} tone={outCount ? 'bad' : attention.length ? 'warn' : 'default'}
            sub={outCount ? `${outCount} já acabaram` : attention.length ? 'acabam antes ou perto da próxima compra chegar' : 'tudo coberto'} />
          <Stat label="Compra sugerida" value={formatBRL(buyCents)} sub="para cobrir o prazo do fornecedor + 30 dias" />
          <Stat label="Dinheiro parado" value={formatBRL(stuckCents)} sub={stuck.length ? `${stuck.length} produto(s) sem giro ou com mais de 4 meses de estoque` : 'nenhum produto encalhado'} />
        </div>

        {from123.size > 0 && (
          <p className="rounded-xl bg-forest-50 px-4 py-3 text-sm text-forest-700"><b className="text-forest-900">Saldo da 123log.</b> {from123.size === 1 ? 'Um produto usa' : `${from123.size} produtos usam`} o saldo de lá, lido a cada 5 minutos{l123?.catalogAt ? <> (última leitura {formatDateTime(l123.catalogAt)})</> : null}. Entrada e perda desses produtos se lançam na 123log.</p>
        )}

        {untracked.length > 0 && (
          <section className="card border-lime-300 bg-lime-200/30">
            <h2 className="font-bold text-forest-900">Comece pela contagem</h2>
            <p className="mt-1 text-sm text-forest-600">
              {untracked.length === rows.length ? 'Nenhum produto tem estoque contado ainda.' : `${untracked.length} produto(s) ainda sem contagem.`}{' '}
              Informe quanto há na prateleira: a partir daí, cada venda baixa sozinha. Enquanto não houver contagem, o produto vende normalmente, sem controle de saldo.
            </p>
          </section>
        )}

        {attention.length > 0 && (
          <section aria-labelledby="atencao">
            <h2 id="atencao" className="mb-3 text-lg font-bold text-forest-900">Precisa de atenção</h2>
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {attention.map((r) => (
                <li key={r.productId} className="card flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-forest-900">{r.name}</p>
                      <p className="font-mono text-xs text-forest-400">{r.sku}</p>
                    </div>
                    <Tone tone={TONE[r.status]}>{STOCK_STATUS_LABEL[r.status]}</Tone>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className={`text-2xl font-bold tabular-nums ${r.quantity <= 0 ? 'text-red-600' : 'text-forest-900'}`}>{fmt(r.quantity)}</p>
                      <p className="text-xs text-forest-400">em estoque{r.reserved ? ` · ${fmt(r.reserved)} em rascunho` : ''}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-forest-900">
                        {r.status === 'out' ? 'Acabou' : r.daysCover === null ? 'Sem vendas recentes' : r.daysCover < 1 ? 'Acaba hoje' : `Acaba em ${days(r.daysCover)}`}
                      </p>
                      <p className="text-xs text-forest-400">vende {perDay(r.avgDaily)}<Trend t={r.trend} /> · prazo {r.leadDays} d</p>
                    </div>
                  </div>
                  {r.suggestedBuy > 0 && (
                    <p className="rounded-xl bg-forest-50 px-3 py-2 text-sm text-forest-700">
                      Comprar <b className="tabular-nums">{fmt(r.suggestedBuy)} un.</b>
                      {r.costCents > 0 && <> · cerca de <b>{formatBRL(r.suggestedBuy * r.costCents)}</b></>}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="card overflow-x-auto p-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5">
            <h2 className="text-lg font-bold text-forest-900">Todos os produtos ({rows.length})</h2>
            <p className="text-xs text-forest-400">Ritmo: média dos últimos 30 dias com peso maior na última semana. Linha na barra = prazo do fornecedor.</p>
          </div>
          <table className="table mt-2">
            <thead><tr>
              <th>Produto</th><th className="text-right">Saldo</th><th className="text-right">Rascunho</th><th className="text-right">Vendas</th>
              <th>Cobertura</th><th className="text-right">Repor com</th><th className="text-right">Sugestão</th><th>Situação</th>{canManage && <th />}
            </tr></thead>
            <tbody>{sorted.map((r) => (
              <tr key={r.productId} id={`p-${r.productId}`} className={sp.produto === r.productId ? 'bg-lime-200/30' : ''}>
                <td className="font-semibold text-forest-900">{r.name}<div className="font-mono text-xs font-normal text-forest-400">{r.sku}{from123.has(r.productId) && <span className="ml-2 font-sans font-semibold text-leaf-700">saldo da 123log</span>}</div></td>
                <td className={`text-right font-semibold tabular-nums ${!r.tracked ? 'text-forest-300' : r.quantity <= 0 ? 'text-red-600' : 'text-forest-900'}`}>{r.tracked ? fmt(r.quantity) : '—'}</td>
                <td className="text-right tabular-nums text-forest-500">{r.reserved ? fmt(r.reserved) : '—'}</td>
                <td className="whitespace-nowrap text-right tabular-nums">{perDay(r.avgDaily)}<Trend t={r.trend} /></td>
                <td><Cover r={r} /></td>
                <td className="text-right tabular-nums text-forest-500" title={r.minQuantity === null ? 'automático: consumo até a compra chegar + 7 dias' : 'mínimo informado'}>
                  {r.tracked ? <>{fmt(r.reorderPoint)}{r.minQuantity === null && <span className="text-[10px] text-forest-300"> auto</span>}</> : '—'}
                </td>
                <td className="text-right font-semibold tabular-nums">{r.suggestedBuy ? fmt(r.suggestedBuy) : '—'}</td>
                <td><Tone tone={TONE[r.status]}>{STOCK_STATUS_LABEL[r.status]}</Tone></td>
                {canManage && (
                  <td>
                    <details>
                      <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-leaf-600">{r.tracked ? 'Contar / configurar' : 'Fazer contagem'}</summary>
                      <div className="mt-3 space-y-3 text-left sm:min-w-[420px]">
                        {!from123.has(r.productId) && <CountForm productId={r.productId} current={r.quantity} first={!r.tracked} />}
                        {r.tracked && <SettingsForm productId={r.productId} min={r.minQuantity} lead={r.leadDays} />}
                      </div>
                    </details>
                  </td>
                )}
              </tr>))}
            </tbody>
          </table>
        </section>

        <div className="grid gap-6 lg:grid-cols-[1fr_1.15fr]">
          {canManage && tracked.some((r) => !from123.has(r.productId)) && (
            <section className="card self-start">
              <h2 className="mb-1 font-bold text-forest-900">Lançar movimento</h2>
              <p className="mb-4 text-sm text-forest-500">Vendas, cancelamentos e devoluções entram sozinhos. Aqui ficam as compras, perdas e ajustes.</p>
              <EntryForm products={tracked.filter((r) => !from123.has(r.productId)).map((r) => ({ id: r.productId, name: r.name }))} initial={sp.produto} />
            </section>
          )}
          <section className="card">
            <h2 className="mb-3 font-bold text-forest-900">Últimas movimentações</h2>
            {moves.length === 0 ? <p className="text-sm text-forest-400">Nenhuma movimentação ainda.</p> : (
              <ol className="divide-y divide-forest-50">
                {moves.map((m) => (
                  <li key={m.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate text-forest-900"><b>{STOCK_KIND_LABEL[m.kind]}</b> · {m.productName}</p>
                      <p className="truncate text-xs text-forest-400">
                        {m.orderId && m.orderNumber !== null && canOrders ? <Link href={`/pedidos/${m.orderId}`} className="font-semibold text-leaf-700 hover:text-forest-900">Pedido #{m.orderNumber}</Link> : m.note}
                        {m.actor ? ` · ${m.actor}` : ''} · {formatDateTime(m.at)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={`font-semibold tabular-nums ${m.kind === 'count' ? 'text-forest-700' : m.quantity > 0 ? 'text-leaf-700' : 'text-forest-900'}`}>
                        {m.kind === 'count' ? `= ${fmt(m.balanceAfter)}` : m.quantity > 0 ? `+${fmt(m.quantity)}` : fmt(m.quantity)}
                      </p>
                      <p className="text-xs tabular-nums text-forest-400">saldo {fmt(m.balanceAfter)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </>)}
    </div>
  );
}
