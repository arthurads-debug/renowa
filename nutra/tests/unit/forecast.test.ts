import { describe, expect, it } from 'vitest';
import { EXPECTED_FRUSTRATION, forecast } from '@nutra/shared';
import { shipmentTarget } from '../../apps/web/lib/log123-core';

describe('frustração esperada', () => {
  const open = { net: 100000, product: 7000, commission: 5000, tax: 0 };
  it('10% das vendas em aberto: perde a venda, recupera produto e comissão, o frete fica', () => {
    expect(EXPECTED_FRUSTRATION).toBe(10);
    expect(forecast({ sold: 100000, net: 100000, profit: 40000, open }, 10)).toEqual({ lostSales: 10000, saved: 1200, impact: 8800, profit: 31200, costs: 68800 });
    expect(forecast({ sold: 100000, net: 100000, profit: 40000, open }, 0)).toMatchObject({ impact: 0, profit: 40000, costs: 60000 });
  });
  it('o que já se perdeu conta dentro da porcentagem; passou dela, nada a mais', () => {
    const b = { sold: 100000, net: 94000, profit: 30000, open: { net: 60000, product: 6000, commission: 0, tax: 0 } };
    expect(forecast(b, 10)).toMatchObject({ lostSales: 4000, saved: 400, profit: 26400 });
    expect(forecast(b, 5)).toMatchObject({ lostSales: 0, profit: 30000 });
  });
  it('nunca perde mais do que está em aberto; tudo pago = resultado real; valor estranho não quebra', () => {
    expect(forecast({ sold: 100000, net: 100000, profit: 1000, open: { net: 3000, product: 100, commission: 0, tax: 0 } }, 50)).toMatchObject({ lostSales: 3000, saved: 100 });
    expect(forecast({ sold: 100000, net: 100000, profit: 1000, open: { net: 0, product: 0, commission: 0, tax: 0 } }, 90)).toMatchObject({ impact: 0, profit: 1000 });
    expect(forecast({ sold: 0, net: 0, profit: -500, open: { net: 0, product: 0, commission: 0, tax: 0 } }, NaN)).toMatchObject({ profit: -500, costs: 500 });
  });
});

describe('123log: roubo e extravio', () => {
  it('só com texto claro', () => {
    expect(shipmentTarget('done', 'Objeto roubado')).toBe('stolen');
    expect(shipmentTarget('done', 'Carga furtada em trânsito')).toBe('stolen');
    expect(shipmentTarget('done', 'Objeto extraviado')).toBe('stolen');
    expect(shipmentTarget('done', 'Objeto não extraviado')).toBe('in_transit');
    expect(shipmentTarget('done', 'Saída da unidade')).toBe('posted');
  });
});
