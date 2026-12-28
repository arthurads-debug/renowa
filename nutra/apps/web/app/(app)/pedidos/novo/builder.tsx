'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ActionForm } from '@/components/ui/action-form';
import { createOrderAction } from '../actions';

type Cat = { key: string; label: string; priceCents: number };
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const toCents = (s: string) => { const v = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? Math.round(v * 100) : 0; };

export function OrderBuilder({ customers, catalog, sellers, customerId, addresses, canPii, conversationId }: {
  customers: { id: string; name: string; phone: string | null }[]; catalog: Cat[]; sellers: { userId: string; name: string }[];
  customerId: string; addresses: { id: string; text: string; isDefault: boolean }[]; canPii: boolean; conversationId?: string;
}) {
  const router = useRouter();
  const [lines, setLines] = useState([{ key: catalog[0]!.key, quantity: 1 }]);
  const [discount, setDiscount] = useState('0,00');
  const [shipping, setShipping] = useState('0,00');
  const set = (i: number, v: Partial<{ key: string; quantity: number }>) => setLines((xs) => xs.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const subtotal = useMemo(() => lines.reduce((s, l) => s + (catalog.find((c) => c.key === l.key)?.priceCents ?? 0) * l.quantity, 0), [lines, catalog]);
  const items = lines.map((l) => (l.key.startsWith('p:') ? { productId: l.key.slice(2), quantity: l.quantity } : { kitId: l.key.slice(2), quantity: l.quantity }));
  return (
    <ActionForm action={createOrderAction} submit="Criar pedido (rascunho)" goTo="/pedidos/:id" className="grid gap-6 lg:grid-cols-3">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      {conversationId && <input type="hidden" name="conversationId" value={conversationId} />}
      <div className="card space-y-4 lg:col-span-2">
        <label className="label">Cliente
          <select name="customerId" required value={customerId} onChange={(e) => router.replace(`/pedidos/novo?cliente=${e.target.value}${conversationId ? `&conversa=${conversationId}` : ''}`)} className="input mt-1">
            <option value="" disabled>Selecione…</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
          </select>
        </label>
        {customerId && canPii && (
          <label className="label">Endereço de entrega
            <select name="addressId" defaultValue={addresses.find((a) => a.isDefault)?.id ?? ''} className="input mt-1">
              <option value="">Sem endereço (retirada ou definir depois)</option>
              {addresses.map((a) => <option key={a.id} value={a.id}>{a.text}</option>)}
            </select>
          </label>
        )}
        <div>
          <p className="label">Itens</p>
          <ul className="mt-1 space-y-2">{lines.map((l, i) => {
            const c = catalog.find((x) => x.key === l.key);
            return (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <select value={l.key} onChange={(e) => set(i, { key: e.target.value })} className="input min-w-0 flex-1 max-sm:flex-none">
                  {catalog.map((x) => <option key={x.key} value={x.key}>{x.label} — {brl(x.priceCents)}</option>)}
                </select>
                <input type="number" min={1} max={1000} value={l.quantity} onChange={(e) => set(i, { quantity: Math.max(1, Number(e.target.value) || 1) })} className="input w-24" aria-label="Quantidade" />
                <span className="ml-auto w-28 text-right text-sm tabular-nums text-forest-600">{brl((c?.priceCents ?? 0) * l.quantity)}</span>
                <button type="button" onClick={() => setLines((xs) => xs.filter((_, j) => j !== i))} disabled={lines.length === 1} className="btn-secondary px-3" aria-label="Remover item">✕</button>
              </li>);
          })}</ul>
          <button type="button" onClick={() => setLines((xs) => [...xs, { key: catalog[0]!.key, quantity: 1 }])} className="mt-1 py-2 text-sm font-semibold text-leaf-600">＋ Adicionar item</button>
        </div>
        <label className="label">Origem do anúncio (opcional)
          <input name="origin" maxLength={4000} placeholder="Cole a primeira mensagem do cliente ou o código #K7P2Q" className="input mt-1" />
          <span className="mt-1 block text-xs font-normal text-forest-400">O Nutra acha o criativo, o conjunto e a campanha pelo código.</span>
        </label>
        <label className="label">Observações<textarea name="notes" rows={2} className="input mt-1" /></label>
      </div>
      <aside className="card h-fit space-y-3">
        <label className="label">Desconto (R$)<input name="discountCents" value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" className="input mt-1" /></label>
        <label className="label">Frete (R$)<input name="shippingCents" value={shipping} onChange={(e) => setShipping(e.target.value)} inputMode="decimal" className="input mt-1" /></label>
        {sellers.length > 0 && (
          <label className="label">Vendedor
            <select name="sellerId" defaultValue="" className="input mt-1"><option value="">Eu mesmo</option>
              {sellers.map((s) => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select>
          </label>
        )}
        <dl className="space-y-1 border-t border-forest-100 pt-3 text-sm">
          <div className="flex justify-between"><dt className="text-forest-400">Subtotal</dt><dd className="tabular-nums">{brl(subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-forest-400">Desconto</dt><dd className="tabular-nums">− {brl(toCents(discount))}</dd></div>
          <div className="flex justify-between"><dt className="text-forest-400">Frete</dt><dd className="tabular-nums">+ {brl(toCents(shipping))}</dd></div>
          <div className="flex justify-between text-base font-bold text-forest-900"><dt>Total estimado</dt><dd className="tabular-nums">{brl(subtotal - toCents(discount) + toCents(shipping))}</dd></div>
        </dl>
        <p className="text-xs text-forest-400">Estimativa. O total oficial é calculado pelo servidor ao salvar.</p>
      </aside>
    </ActionForm>
  );
}
