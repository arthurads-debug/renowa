import { describe, expect, it } from 'vitest';
import { draftChoice } from '../../apps/web/app/(app)/vendedor/pedido/draft';

const kits = [{ id: 'k4', items: [{ productId: 'u', quantity: 4 }] }, { id: 'k6', items: [{ productId: 'u', quantity: 6 }] }];
const item = (over: object) => ({ productId: null, kitId: null, quantity: 1, description: 'Item', ...over });

describe('editar rascunho: itens → escolha da tela', () => {
  it('um kit abre no kit; frascos avulsos abrem no personalizado', () => {
    expect(draftChoice([item({ kitId: 'k4' })], kits, ['u'])).toEqual({ kitId: 'k4', qty: {}, note: null });
    expect(draftChoice([item({ productId: 'u', quantity: 5 })], kits, ['u'])).toEqual({ kitId: null, qty: { u: 5 }, note: null });
  });
  it('mais de um kit vira a soma dos frascos, com aviso', () => {
    const r = draftChoice([item({ kitId: 'k4', quantity: 2, description: 'Kit 4' }), item({ productId: 'u' })], kits, ['u']);
    expect(r).toMatchObject({ kitId: null, qty: { u: 9 } }); expect(r.note).toContain('2× Kit 4');
  });
  it('kit ou produto desativado: nada marcado e a tela diz o que havia', () => {
    expect(draftChoice([item({ kitId: 'x', description: 'Kit antigo' })], kits, ['u'])).toMatchObject({ kitId: null, qty: {}, note: expect.stringContaining('Kit antigo') });
    expect(draftChoice([item({ productId: 'z' })], kits, ['u'])).toMatchObject({ qty: {}, note: expect.stringContaining('Escolha de novo') });
  });
});
