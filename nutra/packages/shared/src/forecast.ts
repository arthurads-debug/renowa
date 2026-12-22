/** Frustração esperada: que parte dos pedidos do período não vai ser paga. Tudo em centavos inteiros. */
export const EXPECTED_FRUSTRATION = 10;

export interface ForecastBase {
  sold: number; net: number; profit: number;
  /** Pedidos ainda em aberto: o que falta receber e os custos que somem se eles se perderem (produto volta; comissão e imposto não são devidos). */
  open: { net: number; product: number; commission: number; tax: number };
}
export interface Forecast {
  /** Vendas que ainda se espera perder, além das já perdidas. */ lostSales: number;
  /** O que deixa de ser gasto com elas. */ saved: number;
  /** Quanto o lucro diminui. */ impact: number; profit: number; costs: number;
}

/**
 * `percent` vale para todos os pedidos do período. O que já se perdeu de verdade conta primeiro: só o que falta para chegar
 * na porcentagem é tirado dos pedidos em aberto. O frete não volta: pedido frustrado custa a ida.
 */
export function forecast(b: ForecastBase, percent: number): Forecast {
  const p = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const already = b.sold - b.net;
  const lostSales = Math.min(Math.max(0, b.open.net), Math.max(0, Math.round((b.sold * p) / 100) - already));
  const saved = b.open.net > 0 ? Math.round(((b.open.product + b.open.commission + b.open.tax) * lostSales) / b.open.net) : 0;
  const impact = lostSales - saved; const profit = b.profit - impact;
  return { lostSales, saved, impact, profit, costs: b.sold - profit };
}
