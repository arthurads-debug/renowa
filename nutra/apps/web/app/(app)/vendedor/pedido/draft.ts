import type { Creative } from '@nutra/domain';

/** Rascunho aberto para edição, já no formato dos campos. */
export interface DraftValues {
  id: string; number: number; name: string; phone: string; cpf: string; zip: string; street: string; number_: string; complement: string; district: string; city: string; state: string; notes: string;
  kitId: string | null; qty: Record<string, number>; totalCents: number; cardFeeCents: number; method: string | null; note: string | null; creative: Creative | null;
}

interface Item { productId: string | null; kitId: string | null; quantity: number; description: string }
interface Kit { id: string; items: { productId: string; quantity: number }[] }

/**
 * Itens do rascunho → escolha da tela: um kit só abre no kit; o resto vira quantidade de frascos no "Personalizado".
 * Produto ou kit desativado: nada vem marcado e a tela diz o que havia, para ninguém salvar faltando item.
 */
export function draftChoice(items: Item[], kits: Kit[], activeProducts: string[]): Pick<DraftValues, 'kitId' | 'qty' | 'note'> {
  const one = items.length === 1 ? items[0]! : null;
  if (one?.kitId && one.quantity === 1 && kits.some((k) => k.id === one.kitId)) return { kitId: one.kitId, qty: {}, note: null };
  const qty: Record<string, number> = {}; let lost = false;
  for (const i of items) {
    const parts = i.productId ? [{ productId: i.productId, quantity: 1 }] : kits.find((k) => k.id === i.kitId)?.items ?? [];
    if (!parts.length) lost = true;
    for (const p of parts) { if (!activeProducts.includes(p.productId)) lost = true; qty[p.productId] = (qty[p.productId] ?? 0) + p.quantity * i.quantity; }
  }
  if (lost || Object.values(qty).some((q) => q > 999)) return { kitId: null, qty: {}, note: `O rascunho tinha: ${items.map((i) => `${i.quantity}× ${i.description}`).join(', ')}. Escolha de novo o kit ou a quantidade.` };
  return { kitId: null, qty, note: items.some((i) => i.kitId) ? `O rascunho tinha: ${items.map((i) => `${i.quantity}× ${i.description}`).join(', ')}. Juntei tudo na quantidade abaixo.` : null };
}
