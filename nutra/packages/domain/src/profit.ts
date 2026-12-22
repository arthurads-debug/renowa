import type { Tx } from '@nutra/database';
import { parseBRL } from '@nutra/shared';
import { costSettingInput, periodInput } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/** As partes do custo (handling = logística da 123log, à parte do frete), mais as outras despesas lançadas. Tudo em centavos. */
export interface Costs { product: number; freight: number; handling: number; ads: number; salary: number; commission: number; tools: number; tax: number; other: number }
export interface ProfitRow extends Costs {
  key: string; label: string; orders: number; units: number; sold: number; net: number; received: number;
  /** Pedidos ainda não enviados (frete nem existe) e enviados sem o valor do frete. */ waiting: number; missing: number; profit: number;
}
export interface ProfitKit extends ProfitRow { minSold: number; maxSold: number }
export interface ProfitOrder {
  id: string; number: number; code: string | null; day: string; seller: string; kit: string; units: number; sold: number; net: number; received: number;
  product: number; freight: number; /** Logística da 123log; null = ainda não cobrada. */ handling: number | null; freightState: 'ok' | 'waiting' | 'missing'; commission: number; tax: number; profit: number; logistics: string; financial: string;
}
/** Perdas na entrega: devolvidos (perde o frete), roubados (perde também o produto) e entregues que não pagaram. */
export interface ProfitLoss { kind: 'returned' | 'stolen' | 'unpaid'; orders: number; sold: number; product: number; freight: number; handling: number; loss: number; /** sem o valor do frete ainda */ noFreight: number }
export type CostKind = 'salary' | 'tools' | 'tax';
export interface ProfitReport {
  from: string; to: string; total: ProfitRow; days: ProfitRow[]; kits: ProfitKit[]; sellers: ProfitRow[]; orders: ProfitOrder[];
  /** Categorias de Despesas trocadas por valor definido ou pelos anúncios importados. */ configured: string[];
  settings: { kind: CostKind; from: string; value: number }[]; commissionBp: number | null; commissionPlans: number; noSeller: number; /** Pedidos já enviados sem o valor da logística. */ handlingMissing: number;
  /** Pedidos em aberto, base da frustração esperada. */ open: { orders: number; net: number; product: number; commission: number; tax: number }; losses: ProfitLoss[];
}

type J = Record<string, unknown>;
function row(x: J): ProfitRow {
  const c: Costs = { product: n(x.product), freight: n(x.freight), handling: n(x.handling), ads: n(x.ads), salary: n(x.salary), commission: n(x.commission), tools: n(x.tools), tax: n(x.tax), other: n(x.other) };
  const net = n(x.net);
  return { key: String(x.key ?? 'total'), label: String(x.label ?? 'Total'), orders: n(x.orders), units: n(x.units), sold: n(x.sold), net, received: n(x.received),
    waiting: n(x.waiting), missing: n(x.missing), ...c, profit: net - Object.values(c).reduce((a, b) => a + b, 0) };
}

/**
 * Custos e lucro do período. O lucro é o previsto: conta o que ainda vai ser pago e tira o que se perdeu.
 * Por kit, vendedora e pedido só entram os custos de cada pedido (produto, frete, comissão e imposto).
 */
export async function profitReport(tx: Tx, org: string, raw: unknown): Promise<ProfitReport> {
  const p = periodInput.parse(raw);
  const j = (await guard(tx.query<{ j: Record<string, J[]> & J }>('select public.profit_report($1,$2,$3) as j', [org, p.from, p.to]))).rows[0]!.j;
  return {
    from: p.from, to: p.to, total: row(j.total as unknown as J), days: j.days!.map(row), sellers: j.sellers!.map(row),
    kits: j.kits!.map((x) => ({ ...row(x), minSold: n(x.min_sold), maxSold: n(x.max_sold) })),
    orders: j.orders!.map((x) => {
      const r = row(x);
      return { id: String(x.id), number: n(x.number), code: (x.code as string | null) ?? null, day: String(x.d), seller: String(x.seller), kit: String(x.kit), units: r.units, sold: r.sold, net: r.net,
        received: r.received, product: r.product, freight: r.freight, handling: x.handling === null || x.handling === undefined ? null : r.handling, freightState: x.freight_state as ProfitOrder['freightState'], commission: r.commission, tax: r.tax, profit: r.profit,
        logistics: String(x.logistics), financial: String(x.financial) };
    }),
    configured: j.configured as unknown as string[],
    settings: j.settings!.map((x) => ({ kind: x.kind as CostKind, from: String(x.from), value: n(x.value) })),
    commissionBp: j.commission_bp === null ? null : n(j.commission_bp), commissionPlans: n(j.commission_plans), noSeller: n(j.no_seller), handlingMissing: n((j.total as unknown as J).handling_missing),
    open: (({ orders, net, product, commission, tax }: J) => ({ orders: n(orders), net: n(net), product: n(product), commission: n(commission), tax: n(tax) }))((j.open as unknown as J) ?? {}),
    losses: (j.losses ?? []).map((x) => ({ kind: x.kind as ProfitLoss['kind'], orders: n(x.orders), sold: n(x.sold), product: n(x.product), freight: n(x.freight), handling: n(x.handling), loss: n(x.loss), noFreight: n(x.no_freight) })),
  };
}

/** Define salário fixo ou ferramentas (R$ por mês) ou impostos (%), valendo a partir de um mês. Vazio apaga o valor daquele mês. */
export async function saveCostSetting(tx: Tx, org: string, raw: unknown): Promise<void> {
  const i = costSettingInput.parse(raw);
  await requirePermission(tx, org, 'finance.manage');
  await guard(tx.query('select public.cost_setting_save($1,$2,$3,$4)', [org, i.kind, i.value, `${i.month}-01`]));
}

const plain = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/**
 * Relatório financeiro da 123log copiado da tela ou exportado em CSV → número do pedido, frete e logística (null sem a coluna).
 * Exige o cabeçalho (ID e Frete): sem ele não dá para saber qual coluna é o frete.
 */
export function parseFreightReport(text: string): { number: string; cents: number; handling: number | null }[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = ['\t', ';', ','].find((s) => lines.some((l) => { const c = l.split(s).map((x) => plain(x.replace(/"/g, ''))); return c.includes('id') && c.includes('frete'); }));
  const split = (l: string) => {
    if (sep === '\t') return l.split('\t').map((x) => x.trim());
    const out: string[] = []; let cur = ''; let q = false;
    for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; }
    return [...out, cur.trim()];
  };
  if (!sep) throw new DomainError('invalid', 'Não achei as colunas "ID" e "Frete". Copie a tabela inteira, com a linha dos títulos.');
  const at = lines.findIndex((l) => { const c = split(l).map(plain); return c.includes('id') && c.includes('frete'); });
  const head = split(lines[at]!).map(plain); const id = head.indexOf('id'); const fr = head.indexOf('frete'); const lg = head.indexOf('logistica');
  const out = new Map<string, { cents: number; handling: number | null }>();
  const read = (v: string, what: string, number: string) => {
    try { return Math.abs(parseBRL(v.replace(/\u00a0/g, ' '))); } catch { throw new DomainError('invalid', `Não entendi ${what} do pedido ${number.slice(0, 40)}: "${v.slice(0, 20)}".`); }
  };
  // Na tabela copiada do painel, a célula da transportadora quebra a linha do pedido em pedaços, com ou sem tabulação entre eles.
  // Pedaço novo só começa um pedido se tiver colunas e não começar por um valor em dinheiro.
  const money = /^-?(R\$\s*)?[\d.]*\d,\d{2}$/;
  const rows: string[][] = [];
  for (const l of lines.slice(at + 1)) {
    const first = l.split('\t')[0]!.trim();
    if (sep !== '\t' || !rows.length || (l.includes('\t') && first && !money.test(first))) rows.push([l]); else rows[rows.length - 1]!.push(l);
  }
  const titles = head.filter(Boolean);
  for (const parts of rows) {
    let c = split(parts[0]!);
    if (parts.length > 1) {
      // juntando os pedaços só valem as células preenchidas: sem todas elas, não dá para saber qual é o frete
      // (texto copiado depois da tabela sobra no fim e é ignorado)
      const cells = parts.flatMap(split).filter(Boolean).slice(0, titles.length);
      if (cells.length !== titles.length || !cells.slice(titles.indexOf('frete')).every((x) => money.test(x))) throw new DomainError('invalid', `Não entendi a linha do pedido ${(cells[0] ?? '').slice(0, 40)}. Copie a tabela inteira de novo.`);
      c = head.map((h) => (h ? cells[titles.indexOf(h)]! : ''));
    }
    const number = (c[id] ?? '').replace(/^#/, ''); const v = c[fr] ?? '';
    if (!number || !v) continue;
    const h = lg < 0 ? '' : (c[lg] ?? '');
    out.set(number, { cents: read(v, 'o frete', number), handling: h && h !== '-' ? read(h, 'a logística', number) : null });
  }
  if (!out.size) throw new DomainError('invalid', 'O relatório não tem nenhum pedido com frete.');
  return [...out].map(([number, x]) => ({ number, ...x }));
}

export async function importFreightReport(tx: Tx, org: string, text: string): Promise<{ saved: number; same: number; unknown: string[] }> {
  await requirePermission(tx, org, 'finance.manage');
  const rows = parseFreightReport(text);
  return (await guard(tx.query<{ r: { saved: number; same: number; unknown: string[] } }>('select public.log123_freight_save($1,$2) as r', [org, JSON.stringify(rows)]))).rows[0]!.r;
}
