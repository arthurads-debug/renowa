/**
 * Cotação PTAX do Banco Central (dados abertos, sem chave). Documentação: INTEGRATIONS.md › PTAX.
 *   GET https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/
 *       CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)
 *       ?@moeda='USD'&@dataInicial='MM-DD-AAAA'&@dataFinalCotacao='MM-DD-AAAA'&$format=json
 *   value[]: { cotacaoCompra, cotacaoVenda (5 casas, reais por 1 unidade), dataHoraCotacao 'AAAA-MM-DD hh:mm:ss',
 *              tipoBoletim 'Abertura' | 'Intermediário' | 'Fechamento' }
 * Só há boletins em dias úteis; o de fechamento sai por volta das 13h.
 */
import { AdsApiError } from './ads';

/** IOF das compras no exterior, em pontos-base (3,5%): vai junto com a cotação do dia no gasto com anúncios. */
export const IOF_BP = 350;

const BASE = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata';

export type Bulletin = 'Fechamento' | 'Intermediário' | 'Abertura';
/** rate: reais por 1 unidade da moeda, em texto com 5 casas (ex.: '5.73440'). */
export interface DayRate { day: string; rate: string; quoteDate: string; bulletin: Bulletin }

const usDate = (iso: string) => { const [y, m, d] = iso.split('-'); return `${m}-${d}-${y}`; };
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const RANK: Record<string, number> = { Abertura: 1, 'Intermediário': 2, Fechamento: 3 };

interface Quote { date: string; at: string; rate: string; bulletin: Bulletin }

/**
 * Cotação de venda para cada dia de [from, to]: fechamento do dia; sem ele, o último boletim do dia
 * (hoje, antes do fechamento); sem cotação no dia (fim de semana, feriado, antes das 10h), o último
 * fechamento anterior. Erro se não houver nenhuma cotação utilizável (moeda que o BC não cota).
 */
export async function ptaxDailyRates(currency: string, from: string, to: string, f: typeof fetch = fetch, provider: 'meta' | 'google' = 'meta'): Promise<DayRate[]> {
  if (!/^[A-Z]{3}$/.test(currency) || currency === 'BRL') throw new Error(`moeda inválida: ${currency}`);
  const start = shift(from, -10); // cobre fins de semana e feriados antes do primeiro dia
  const url = `${BASE}/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)`
    + `?@moeda='${currency}'&@dataInicial='${usDate(start)}'&@dataFinalCotacao='${usDate(to)}'&$format=json&$select=cotacaoVenda,dataHoraCotacao,tipoBoletim`;
  let body: { value?: { cotacaoVenda?: unknown; dataHoraCotacao?: unknown; tipoBoletim?: unknown }[] };
  try {
    const res = await f(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = (await res.json()) as typeof body;
  } catch (e) {
    throw new AdsApiError(provider, 'Não foi possível buscar a cotação do dólar no Banco Central agora. A importação tenta de novo no próximo minuto.', 502, `ptax ${currency}: ${String(e).slice(0, 200)}`);
  }
  const quotes: Quote[] = [];
  for (const v of body.value ?? []) {
    const n = Number(v.cotacaoVenda);
    const at = String(v.dataHoraCotacao ?? '');
    const b = String(v.tipoBoletim ?? 'Fechamento') as Bulletin;
    if (!(n > 0) || !/^\d{4}-\d{2}-\d{2}/.test(at) || !RANK[b]) continue;
    quotes.push({ date: at.slice(0, 10), at, rate: n.toFixed(5), bulletin: b });
  }
  // melhor cotação de cada data: fechamento > intermediário mais recente > abertura
  const best = new Map<string, Quote>();
  for (const q of quotes) {
    const cur = best.get(q.date);
    if (!cur || RANK[q.bulletin]! > RANK[cur.bulletin]! || (RANK[q.bulletin] === RANK[cur.bulletin] && q.at > cur.at)) best.set(q.date, q);
  }
  const closings = [...best.values()].filter((q) => q.bulletin === 'Fechamento').sort((a, b) => a.date.localeCompare(b.date));
  const out: DayRate[] = [];
  for (let d = from; d <= to; d = shift(d, 1)) {
    const same = best.get(d);
    const q = same ?? [...closings].reverse().find((c) => c.date < d);
    if (!q) throw new AdsApiError(provider, `O Banco Central não tem cotação de ${currency} para ${d.split('-').reverse().join('/')}. Essa conta não pode ser convertida para reais.`, 422, `ptax ${currency} sem cotação em ${d}`);
    out.push({ day: d, rate: q.rate, quoteDate: q.date, bulletin: q.bulletin });
  }
  return out;
}

/** Converte centavos da moeda estrangeira em centavos de real, com o IOF (inteiros, um arredondamento só, meio para cima). */
export function convertCents(cents: number, rate: string, iofBp = IOF_BP): number {
  const m = /^(\d+)\.(\d{5})$/.exec(rate);
  if (!m || !Number.isSafeInteger(cents) || cents < 0 || !Number.isInteger(iofBp) || iofBp < 0) throw new Error('conversão inválida');
  const r = BigInt(m[1]! + m[2]!); // taxa × 100000
  return Number((BigInt(cents) * r * BigInt(10_000 + iofBp) + 500_000_000n) / 1_000_000_000n);
}
