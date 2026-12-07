'use client';
import { useState } from 'react';
import { ActionForm } from '@/components/ui/action-form';
import { stockCountAction, stockEntryAction, stockSettingsAction } from './actions';

export function CountForm({ productId, current, first }: { productId: string; current: number; first: boolean }) {
  return (
    <ActionForm action={stockCountAction} submit={first ? 'Começar a controlar' : 'Salvar contagem'} submitClass="btn text-xs" className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="productId" value={productId} />
      <label className="label">{first ? 'Quantidade na prateleira' : 'Quantidade contada'}
        <input name="quantity" type="number" min={0} required defaultValue={first ? '' : Math.max(0, current)} className="input mt-1 w-32" />
      </label>
    </ActionForm>
  );
}

export function SettingsForm({ productId, min, lead }: { productId: string; min: number | null; lead: number }) {
  return (
    <ActionForm action={stockSettingsAction} submit="Salvar" submitClass="btn-secondary text-xs" className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="productId" value={productId} />
      <label className="label">Prazo do fornecedor (dias)<input name="leadDays" type="number" min={0} max={180} required defaultValue={lead} className="input mt-1 w-28" /></label>
      <label className="label">Estoque mínimo<input name="minQuantity" type="number" min={0} defaultValue={min ?? ''} placeholder="automático" className="input mt-1 w-32" /></label>
    </ActionForm>
  );
}

const KINDS = { purchase: 'Entrada de compra', loss: 'Perda ou avaria', adjustment: 'Ajuste (+ ou −)' } as const;
export function EntryForm({ products, initial }: { products: { id: string; name: string }[]; initial?: string }) {
  const [kind, setKind] = useState<keyof typeof KINDS>('purchase');
  return (
    <ActionForm action={stockEntryAction} submit="Lançar" reset className="grid gap-3 sm:grid-cols-12">
      <label className="label sm:col-span-4">Produto
        <select name="productId" required defaultValue={initial} className="input mt-1">{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </label>
      <label className="label sm:col-span-3">Tipo
        <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof KINDS)} className="input mt-1">
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className="label sm:col-span-2">Quantidade<input name="quantity" type="number" required min={kind === 'adjustment' ? undefined : 1} className="input mt-1" /></label>
      <label className="label sm:col-span-3">{kind === 'purchase' ? 'Custo unitário (R$)' : 'Custo'}
        <input name="unitCostCents" inputMode="decimal" placeholder={kind === 'purchase' ? '0,00 (opcional)' : '—'} disabled={kind !== 'purchase'} className="input mt-1" />
      </label>
      <label className="label sm:col-span-12">Observação<input name="note" maxLength={500} placeholder={kind === 'purchase' ? 'Fornecedor, nota fiscal…' : 'Motivo'} className="input mt-1" /></label>
      {kind === 'purchase' && <p className="text-xs text-forest-400 sm:col-span-12">Com o custo informado, o custo do produto passa a ser a média entre o que havia em estoque e esta compra.</p>}
    </ActionForm>
  );
}
