import { describe, expect, it } from 'vitest';
import { stockInsight } from '@nutra/domain';

const base = { tracked: true, quantity: 100, minQuantity: null, leadDays: 7, sold7d: 7, sold30d: 30, reserved: 0 };

describe('stockInsight', () => {
  it('ritmo, cobertura e ponto de reposição', () => {
    const s = stockInsight(base);
    expect(s.avgDaily).toBe(1);
    expect(s.daysCover).toBe(100);
    expect(s.reorderPoint).toBe(14);       // (7 dias de prazo + 7 de folga) × 1/dia
    expect(s.status).toBe('ok');
    expect(s.suggestedBuy).toBe(0);
  });
  it('acabou, crítico (acaba antes de a compra chegar) e repor', () => {
    expect(stockInsight({ ...base, quantity: 0 }).status).toBe('out');
    const crit = stockInsight({ ...base, quantity: 5 });
    expect(crit.status).toBe('critical');
    expect(crit.suggestedBuy).toBe(37 - 5);  // cobre 7 + 30 dias
    expect(stockInsight({ ...base, quantity: 12 }).status).toBe('low');
  });
  it('rascunhos contam como já vendidos; mínimo informado manda', () => {
    expect(stockInsight({ ...base, quantity: 20, reserved: 8 }).status).toBe('low');
    expect(stockInsight({ ...base, quantity: 20, minQuantity: 30 }).reorderPoint).toBe(30);
  });
  it('tendência pesa a última semana; parado e excesso', () => {
    const up = stockInsight({ ...base, sold7d: 14 });
    expect(up.trend).toBeCloseTo(1);
    expect(up.avgDaily).toBe(1.5);
    expect(stockInsight({ ...base, sold7d: 0, sold30d: 0 }).status).toBe('idle');
    expect(stockInsight({ ...base, quantity: 500 }).status).toBe('excess');
    expect(stockInsight({ ...base, tracked: false }).status).toBe('untracked');
  });
});
