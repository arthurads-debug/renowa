import { adCodeAdName, adCodeMessage, type AdCodeRow } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { CopyField } from '@/components/ui/copy-field';
import { createAdCodesAction, deleteAdCodeAction } from '@/app/(app)/trafego/actions';

const roas = (r: AdCodeRow) => (r.spendCents > 0 ? `${(r.revenueCents / r.spendCents).toFixed(2)}x` : '—');
const cpa = (r: AdCodeRow) => (r.orders > 0 && r.spendCents > 0 ? formatBRL(Math.round(r.spendCents / r.orders)) : '—');

type Sum = { spendCents: number; orders: number; revenueCents: number; conversations: number };
const sum = (rows: AdCodeRow[]): Sum => rows.reduce((a, r) => ({
  spendCents: a.spendCents + r.spendCents, orders: a.orders + r.orders, revenueCents: a.revenueCents + r.revenueCents, conversations: a.conversations + r.conversations,
}), { spendCents: 0, orders: 0, revenueCents: 0, conversations: 0 });
const sumRoas = (s: Sum) => (s.spendCents > 0 ? `${(s.revenueCents / s.spendCents).toFixed(2)}x` : '—');

function group<T>(xs: T[], key: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); m.set(k, [...(m.get(k) ?? []), x]); }
  return [...m.entries()];
}

/**
 * Rastreio por criativo: monta os códigos (um por criativo) e mostra o resultado de cada um no período.
 * O código vai no nome do anúncio ("Nome [K7P2Q]") e na mensagem pronta do WhatsApp ("... #K7P2Q").
 */
export function AdCodes({ rows, canManage, periodLabel }: { rows: AdCodeRow[]; canManage: boolean; periodLabel: string }) {
  const campaigns = group(rows, (r) => r.campaignId);
  return (
    <section className="card space-y-5" id="criativos">
      <div>
        <h2 className="text-lg font-bold text-forest-900">Rastreio por criativo</h2>
        <p className="mt-1 max-w-3xl text-sm text-forest-500">
          Cada criativo ganha um código. Ele vai no <b>nome do anúncio</b> e na <b>mensagem pronta do WhatsApp</b>.
          O Nutra liga o anúncio sozinho quando ele começa a gastar, e a venda entra no criativo quando o pedido tem a mensagem do cliente.
        </p>
      </div>

      <ol className="grid gap-3 text-sm sm:grid-cols-3">
        {[
          ['1', 'Gere os códigos', 'Escreva o nome da campanha (igual ao do Gerenciador) e os criativos, um por linha.'],
          ['2', 'Cole no Gerenciador', 'Em cada anúncio, use o nome com o código e a mensagem pronta com #código.'],
          ['3', 'No pedido, cole a mensagem', 'Ao criar o pedido, cole a primeira mensagem do cliente: o Nutra acha o criativo.'],
        ].map(([n, t, d]) => (
          <li key={n} className="flex gap-3 rounded-2xl bg-forest-50/70 p-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-forest-900 text-xs font-bold text-lime-300">{n}</span>
            <span><b className="block text-forest-900">{t}</b><span className="text-forest-500">{d}</span></span>
          </li>
        ))}
      </ol>

      {canManage && (
        <ActionForm action={createAdCodesAction} submit="Gerar códigos" reset className="grid items-start gap-3 rounded-2xl border border-forest-100 p-4 sm:grid-cols-6">
          <label className="label sm:col-span-2">Nome da campanha
            <input name="campaignName" required minLength={2} maxLength={120} placeholder="Urovix · Vendas · Dezembro" className="input mt-1" />
            <span className="mt-1 block text-xs font-normal text-forest-400">Use o mesmo nome do Gerenciador para o gasto entrar sozinho.</span>
          </label>
          <label className="label sm:col-span-4">Criativos, um por linha: Conjunto / Criativo
            <textarea name="lines" required rows={4} className="input mt-1 font-mono text-xs"
              placeholder={'Homens 45+ / Vídeo depoimento\nHomens 45+ / Imagem antes e depois\nAberto / Vídeo médico'} />
          </label>
        </ActionForm>
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-forest-400">Nenhum criativo com código ainda.</p>
      ) : campaigns.map(([cid, items]) => {
        const cs = sum(items);
        return (
          <div key={cid} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-forest-100 pb-2">
              <h3 className="font-bold text-forest-900">{items[0]!.campaign}</h3>
              <p className="text-xs text-forest-500">{periodLabel}: <b className="text-forest-900">{formatBRL(cs.spendCents)}</b> investido ·{' '}
                <b className="text-forest-900">{cs.orders}</b> pedido(s) · <b className="text-forest-900">{formatBRL(cs.revenueCents)}</b> · ROAS <b className="text-forest-900">{sumRoas(cs)}</b></p>
            </div>
            {group(items, (r) => r.adset).map(([adset, ads]) => {
              const s = sum(ads);
              return (
                <div key={adset} className="rounded-2xl border border-forest-100">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 bg-forest-50/60 px-4 py-2 text-sm">
                    <span className="font-semibold text-forest-800">Conjunto · {adset}</span>
                    <span className="text-xs text-forest-500">{formatBRL(s.spendCents)} · {s.orders} pedido(s) · ROAS {sumRoas(s)}</span>
                  </div>
                  <ul className="divide-y divide-forest-100">
                    {ads.map((r) => (
                      <li key={r.id} className="grid gap-3 p-4 lg:grid-cols-12">
                        <div className="lg:col-span-3">
                          <p className="font-semibold text-forest-900">{r.ad}</p>
                          <p className="mt-0.5 font-mono text-xs text-forest-500">#{r.code}</p>
                          <p className={`mt-1 inline-flex items-center gap-1.5 text-xs ${r.adId ? 'text-leaf-700' : 'text-amber-700'}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${r.adId ? 'bg-leaf-500' : 'bg-amber-400'}`} />
                            {r.adId ? 'Anúncio ligado' : 'Esperando o anúncio gastar'}
                          </p>
                        </div>
                        <div className="space-y-2 lg:col-span-5">
                          <CopyField label="Nome do anúncio" value={adCodeAdName(r.ad, r.code)} />
                          <CopyField label="Mensagem pronta do WhatsApp" value={adCodeMessage(r.code)} />
                        </div>
                        <dl className="grid grid-cols-3 gap-2 text-xs lg:col-span-4">
                          {[['Investido', formatBRL(r.spendCents)], ['Pedidos', String(r.orders)], ['Faturado', formatBRL(r.revenueCents)],
                            ['ROAS', roas(r)], ['Custo/pedido', cpa(r)], ['Conversas', String(r.conversations)]].map(([k, v]) => (
                            <div key={k} className="rounded-xl bg-forest-50/70 px-2.5 py-2">
                              <dt className="text-forest-400">{k}</dt><dd className="font-semibold tabular-nums text-forest-900">{v}</dd>
                            </div>
                          ))}
                          {canManage && (
                            <div className="col-span-3 flex justify-end">
                              <ActionForm action={deleteAdCodeAction} submit="Remover" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-forest-400 hover:text-red-600" inline
                                confirm={`Remover o criativo "${r.ad}" do rastreio? Os pedidos já ligados a ele ficam sem criativo.`}>
                                <input type="hidden" name="adCodeId" value={r.id} />
                              </ActionForm>
                            </div>
                          )}
                        </dl>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
