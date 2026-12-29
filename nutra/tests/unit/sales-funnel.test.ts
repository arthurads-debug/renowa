import { describe, expect, it } from 'vitest';
import { funnelStart, funnelTone, previousRange, salesFunnel, shiftDay, type FunnelDay } from '@nutra/shared';

const R = { from: '2026-12-01', to: '2026-12-28' };
/** Mesma quantidade todo dia, com um valor antes do período e outro dentro dele. */
const days = (now: Partial<FunnelDay>, before: Partial<FunnelDay>): FunnelDay[] => Array.from({ length: 56 }, (_, i) => {
  const day = shiftDay(R.to, -i); return { day, impressions: 0, clicks: 0, conversations: 0, stages: {}, ...(day >= R.from ? now : before) };
});
const o = (n: number) => ({ n, cents: n * 50000 });

describe('Funil de vendas', () => {
  it('período anterior tem o mesmo tamanho; a leitura cobre oito semanas', () => {
    expect(previousRange(R)).toEqual({ from: '2026-11-03', to: '2026-11-30' });
    expect(funnelStart(R)).toBe('2026-11-03');
    expect(funnelStart({ from: R.to, to: R.to })).toBe('2026-11-03');
    expect(funnelStart({ from: '2026-10-01', to: R.to })).toBe('2026-07-04');
  });
  it('acha o gargalo e calcula quanto ele custa', () => {
    const f = salesFunnel(days({ impressions: 5000, clicks: 100, conversations: 18, stages: { paid: o(2) } }, { impressions: 5000, clicks: 100, conversations: 24, stages: { paid: o(2) } }), R);
    expect(f.steps.map((s) => [s.key, s.count])).toEqual([['seen', 140000], ['clicked', 2800], ['talked', 504], ['bought', 56], ['sent', 56], ['delivered', 56], ['paid', 56]]);
    expect(f.verdict).toBe('bottleneck');
    // 2.800 cliques × (24% − 18%) = 168 conversas; × 11,1% que compram = 18,7 pedidos; × R$ 500,00
    expect(f.bottleneck).toMatchObject({ key: 'talk', extraOrders: 19, extraCents: 933333 });
    expect(f.trend).toMatchObject({ key: 'talk', since: '2026-12-01' });
    expect(f.trend!.weeks.map((w) => w.rate)).toEqual([.24, .24, .24, .24, .18, .18, .18, .18]);
  });
  it('pedido a caminho, esperando envio ou para cobrar não é perda', () => {
    const f = salesFunnel(days({ stages: { waiting: o(3), transit: o(3), collect: o(1), paid: o(1) } }, { stages: { paid: o(8) } }), R);
    expect(f.verdict).toBe('steady');
    expect(f.rates.find((r) => r.key === 'delivery')).toMatchObject({ hits: 56, base: 56, rate: 1 });
    expect(f.rates.find((r) => r.key === 'payment')).toMatchObject({ hits: 28, base: 28, rate: 1 });
    expect(f.steps).toEqual([{ key: 'bought', count: 224 }, { key: 'sent', count: 140 }, { key: 'delivered', count: 56 }, { key: 'paid', count: 28 }]);
  });
  it('devolução em alta vira gargalo de entrega', () => {
    const f = salesFunnel(days({ stages: { paid: o(3), back: o(2) } }, { stages: { paid: o(9), back: o(1) } }), R);
    expect(f.bottleneck).toMatchObject({ key: 'delivery', extraOrders: 42, extraCents: 42 * 50000 });
  });
  it('queda pequena ou com poucos casos não acusa gargalo', () => {
    expect(salesFunnel(days({ clicks: 100, conversations: 23 }, { clicks: 100, conversations: 24 }), R).verdict).toBe('steady');
    const few = salesFunnel([{ day: R.to, impressions: 200, clicks: 9, conversations: 1, stages: { waiting: o(1) } }, { day: '2026-11-20', impressions: 200, clicks: 9, conversations: 5, stages: {} }], R);
    expect(few.verdict).toBe('few'); expect(few.bottleneck).toBeNull();
    const day = salesFunnel([], { from: R.to, to: R.to });
    expect(day).toMatchObject({ verdict: 'few', orders: 0, trend: null });
  });
  it('mais pedidos do que conversas: não compara a etapa', () => {
    expect(salesFunnel(days({ conversations: 2, stages: { paid: o(3) } }, { conversations: 9, stages: { paid: o(8) } }), R).bottleneck).toBeNull();
  });
  it('cor da campanha compara com a média e pede amostra', () => {
    expect([funnelTone(30, 100, .2, 30), funnelTone(20, 100, .2, 30), funnelTone(10, 100, .2, 30), funnelTone(1, 5, .2, 30), funnelTone(1, 50, null, 30)]).toEqual(['good', 'mid', 'low', 'none', 'none']);
  });
});
