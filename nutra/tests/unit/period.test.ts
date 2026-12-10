import { describe, expect, it } from 'vitest';
import { groupSeries, periodFrom, presetRange } from '../../apps/web/lib/period';

describe('Período dos painéis', () => {
  const today = '2026-12-09'; // quarta-feira
  it('atalhos', () => {
    expect(presetRange('hoje', today)).toEqual({ from: today, to: today });
    expect(presetRange('ontem', today)).toEqual({ from: '2026-12-08', to: '2026-12-08' });
    expect(presetRange('semana', today)).toEqual({ from: '2026-12-07', to: today });
    expect(presetRange('semana', '2026-12-07')).toEqual({ from: '2026-12-07', to: '2026-12-07' });
    expect(presetRange('semana', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(presetRange('mes', today)).toEqual({ from: '2026-12-01', to: today });
    expect(presetRange('3m', today)).toEqual({ from: '2026-09-10', to: today });
    expect(presetRange('6m', today)).toEqual({ from: '2026-06-10', to: today });
    expect(presetRange('ano', today)).toEqual({ from: '2026-01-01', to: today });
    expect(presetRange('3m', '2026-05-31')).toEqual({ from: '2026-03-01', to: '2026-05-31' });
    expect(presetRange('ontem', '2026-01-01')).toEqual({ from: '2025-12-31', to: '2025-12-31' });
  });
  it('URL: atalho, personalizado (invertido), inválido cai no padrão', () => {
    expect(periodFrom({ de: '2026-10-15', ate: '2026-10-01' })).toEqual({ from: '2026-10-01', to: '2026-10-15', preset: 'custom' });
    expect(periodFrom({ p: 'ano' }).preset).toBe('ano');
    expect(periodFrom({ p: 'xyz' }).preset).toBe('hoje');
    expect(periodFrom({}, '3m').preset).toBe('3m');
    expect(periodFrom({ de: '2026-13-45' }).preset).toBe('hoje');
    expect(periodFrom({}).preset).toBe('hoje'); // todas as telas abrem em Hoje
  });
  it('série agrupada: dia até 62, semana até 186, mês acima', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), cents: 1 }));
    expect(groupSeries(mk(30), ['cents']).mode).toBe('day');
    const w = groupSeries(mk(90), ['cents']);
    expect(w.mode).toBe('week');
    expect(w.rows.reduce((a, r) => a + r.cents, 0)).toBe(90);
    const m = groupSeries(mk(365), ['cents']);
    expect(m.mode).toBe('month');
    expect(m.rows).toHaveLength(12);
    expect(m.rows[0]).toMatchObject({ key: '2026-01', cents: 31 });
  });
});
