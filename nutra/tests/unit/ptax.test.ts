import { describe, expect, it } from 'vitest';
import { ptax } from '@nutra/integrations';

const reply = (value: unknown[]) => (async () => new Response(JSON.stringify({ value }), { status: 200 })) as unknown as typeof fetch;

describe('PTAX (cotação do Banco Central)', () => {
  const q = (at: string, venda: number, tipoBoletim: string) => ({ cotacaoCompra: venda - 0.0006, cotacaoVenda: venda, dataHoraCotacao: at, tipoBoletim });
  const quotes = [
    q('2026-12-11 10:11:13.6', 5.7322, 'Abertura'), q('2026-12-11 13:09:20.2', 5.7407, 'Fechamento'),
    q('2026-12-14 10:05:00.0', 5.7100, 'Abertura'), q('2026-12-14 13:05:00.0', 5.7200, 'Fechamento'),
    q('2026-12-15 10:05:00.0', 5.7500, 'Abertura'), q('2026-12-15 11:05:00.0', 5.7600, 'Intermediário'), q('2026-12-15 12:05:00.0', 5.7650, 'Intermediário'),
  ];

  it('fechamento do dia; fim de semana usa o último fechamento; hoje sem fechamento usa o último boletim do dia', async () => {
    const r = await ptax.ptaxDailyRates('USD', '2026-12-12', '2026-12-16', reply(quotes));
    expect(r).toEqual([
      { day: '2026-12-12', rate: '5.74070', quoteDate: '2026-12-11', bulletin: 'Fechamento' },
      { day: '2026-12-13', rate: '5.74070', quoteDate: '2026-12-11', bulletin: 'Fechamento' },
      { day: '2026-12-14', rate: '5.72000', quoteDate: '2026-12-14', bulletin: 'Fechamento' },
      { day: '2026-12-15', rate: '5.76500', quoteDate: '2026-12-15', bulletin: 'Intermediário' },
      // 16/12 antes da abertura: último fechamento anterior (14/12), não o intermediário de 15/12
      { day: '2026-12-16', rate: '5.72000', quoteDate: '2026-12-14', bulletin: 'Fechamento' },
    ]);
  });

  it('monta a consulta com a moeda e datas no formato do BC', async () => {
    let url = '';
    const f = (async (u: string) => { url = u; return new Response(JSON.stringify({ value: quotes }), { status: 200 }); }) as unknown as typeof fetch;
    await ptax.ptaxDailyRates('USD', '2026-12-14', '2026-12-14', f);
    expect(url).toContain("@moeda='USD'&@dataInicial='12-04-2026'&@dataFinalCotacao='12-14-2026'");
  });

  it('sem cotação nenhuma ou BC fora do ar vira mensagem clara; BRL não é convertido', async () => {
    await expect(ptax.ptaxDailyRates('XYZ', '2026-12-14', '2026-12-14', reply([]))).rejects.toThrow(/não tem cotação de XYZ/);
    const down = (async () => new Response('erro', { status: 503 })) as unknown as typeof fetch;
    await expect(ptax.ptaxDailyRates('USD', '2026-12-14', '2026-12-14', down)).rejects.toThrow(/cotação do dólar/);
    await expect(ptax.ptaxDailyRates('BRL', '2026-12-14', '2026-12-14', reply(quotes))).rejects.toThrow();
  });

  it('converte centavos com inteiros (sem erro de ponto flutuante), arredondando meio para cima', () => {
    expect(ptax.IOF_BP).toBe(350);
    expect(ptax.convertCents(1000, '5.73440')).toBe(5935); // US$ 10,00 × 5,7344 × 1,035 = 59,351
    expect(ptax.convertCents(1000, '5.73440', 0)).toBe(5734);
    expect(ptax.convertCents(1, '5.73500', 0)).toBe(6); // 5,735 centavos → 6
    expect(ptax.convertCents(0, '5.73440')).toBe(0);
    expect(ptax.convertCents(123456789012, '5.73440', 0)).toBe(707950610910);
    expect(() => ptax.convertCents(100, '5.73440', -1)).toThrow();
    expect(() => ptax.convertCents(100, '5.7')).toThrow();
  });
});
