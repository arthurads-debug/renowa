import { describe, expect, it } from 'vitest';
import { allocate, applyBasisPoints, cents, formatBRL, parseBRL } from '@nutra/shared';
import { businessDate } from '@nutra/shared';

describe('dinheiro em centavos', () => {
  it('converte texto em reais sem erro de ponto flutuante', () => {
    expect(parseBRL('1.234,56')).toBe(123456);
    expect(parseBRL('R$ 0,10')).toBe(10);
    expect(parseBRL('19.9')).toBe(1990);
    expect(parseBRL('297')).toBe(29700);
    expect(parseBRL('-5,5')).toBe(-550);
    expect(() => parseBRL('12,345')).toThrow();
    expect(() => parseBRL('abc')).toThrow();
  });
  it('rejeita centavos não inteiros', () => expect(() => cents(1.5)).toThrow());
  it('formata em BRL', () => {
    expect(formatBRL(cents(123456))).toBe('R$ 1.234,56');
    expect(formatBRL(cents(-5))).toBe('-R$ 0,05');
  });
  it('rateia sem perder centavos', () => {
    const parts = allocate(cents(1000), [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([334, 333, 333]);
  });
  it('aplica percentual em basis points com arredondamento bancário', () => {
    expect(applyBasisPoints(cents(10000), 1250)).toBe(1250);  // 12,5% de R$100
    expect(applyBasisPoints(cents(250), 1000)).toBe(25);
    expect(applyBasisPoints(cents(5), 5000)).toBe(2);   // 2,5 → 2 (par)
    expect(applyBasisPoints(cents(15), 5000)).toBe(8);  // 7,5 → 8 (par)
  });
});

describe('fuso America/Belem', () => {
  it('03:30 UTC ainda é o dia anterior em Belém (UTC-3)', () => {
    expect(businessDate(new Date('2026-12-02T02:30:00Z'))).toBe('2026-12-01');
    expect(businessDate(new Date('2026-12-02T03:30:00Z'))).toBe('2026-12-02');
  });
});
