'use client';
import { useState } from 'react';
import { ActionForm } from '@/components/ui/action-form';
import { saveKitAction, saveProductAction } from './actions';

const money = (c: number) => (c / 100).toFixed(2).replace('.', ',');

export function ProductForm({ p }: { p?: { id: string; sku: string; name: string; description: string | null; priceCents: number; costCents: number; weightGrams: number | null; active: boolean } }) {
  return (
    <ActionForm action={saveProductAction} submit={p ? 'Salvar produto' : 'Cadastrar produto'} reset={!p} className="grid gap-3 sm:grid-cols-6">
      {p && <input type="hidden" name="id" value={p.id} />}
      <label className="label sm:col-span-2">SKU<input name="sku" required defaultValue={p?.sku} className="input mt-1" /></label>
      <label className="label sm:col-span-4">Nome<input name="name" required defaultValue={p?.name} className="input mt-1" /></label>
      <label className="label sm:col-span-2">Preço (R$)<input name="priceCents" required inputMode="decimal" defaultValue={p ? money(p.priceCents) : ''} placeholder="0,00" className="input mt-1" /></label>
      <label className="label sm:col-span-2">Custo (R$)<input name="costCents" required inputMode="decimal" defaultValue={p ? money(p.costCents) : '0,00'} className="input mt-1" /></label>
      <label className="label sm:col-span-2">Peso (g)<input name="weightGrams" inputMode="numeric" defaultValue={p?.weightGrams ?? ''} className="input mt-1" /></label>
      <label className="label sm:col-span-5">Descrição<input name="description" defaultValue={p?.description ?? ''} className="input mt-1" /></label>
      <label className="label flex items-center gap-2 self-end pb-2 sm:col-span-1"><input type="checkbox" name="active" defaultChecked={p?.active ?? true} className="h-4 w-4 accent-leaf-500" /> Ativo</label>
    </ActionForm>
  );
}

type Item = { productId: string; quantity: number };
export function KitForm({ products, k }: {
  products: { id: string; name: string; priceCents: number }[];
  k?: { id: string; sku: string; name: string; description: string | null; priceCents: number; active: boolean; items: Item[] };
}) {
  const [items, setItems] = useState<Item[]>(k?.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) ?? [{ productId: products[0]?.id ?? '', quantity: 1 }]);
  const set = (i: number, v: Partial<Item>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const sum = items.reduce((s, i) => s + (products.find((p) => p.id === i.productId)?.priceCents ?? 0) * i.quantity, 0);
  return (
    <ActionForm action={saveKitAction} submit={k ? 'Salvar kit' : 'Cadastrar kit'} reset={!k} className="grid gap-3 sm:grid-cols-6">
      {k && <input type="hidden" name="id" value={k.id} />}
      <input type="hidden" name="items" value={JSON.stringify(items.filter((i) => i.productId))} />
      <label className="label sm:col-span-2">SKU<input name="sku" required defaultValue={k?.sku} className="input mt-1" /></label>
      <label className="label sm:col-span-4">Nome<input name="name" required defaultValue={k?.name} className="input mt-1" /></label>
      <div className="sm:col-span-6">
        <p className="label">Composição</p>
        <ul className="mt-1 space-y-2">{items.map((it, i) => (
          <li key={i} className="flex gap-2">
            <select value={it.productId} onChange={(e) => set(i, { productId: e.target.value })} className="input flex-1">
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="number" min={1} max={1000} value={it.quantity} onChange={(e) => set(i, { quantity: Math.max(1, Number(e.target.value) || 1) })} className="input w-24" aria-label="Quantidade" />
            <button type="button" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))} disabled={items.length === 1} className="btn-secondary px-3" aria-label="Remover item">✕</button>
          </li>))}
        </ul>
        <button type="button" onClick={() => setItems((xs) => [...xs, { productId: products[0]?.id ?? '', quantity: 1 }])} className="mt-1 py-2 text-sm font-semibold text-leaf-600">＋ Adicionar produto</button>
        <p className="mt-1 text-xs text-forest-400">Soma dos produtos avulsos: R$ {money(sum)} (referência para definir o preço do kit).</p>
      </div>
      <label className="label sm:col-span-2">Preço do kit (R$)<input name="priceCents" required inputMode="decimal" defaultValue={k ? money(k.priceCents) : ''} className="input mt-1" /></label>
      <label className="label sm:col-span-3">Descrição<input name="description" defaultValue={k?.description ?? ''} className="input mt-1" /></label>
      <label className="label flex items-center gap-2 self-end pb-2"><input type="checkbox" name="active" defaultChecked={k?.active ?? true} className="h-4 w-4 accent-leaf-500" /> Ativo</label>
    </ActionForm>
  );
}
