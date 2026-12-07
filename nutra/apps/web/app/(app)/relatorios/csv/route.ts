import { NextResponse, type NextRequest } from 'next/server';
import { salesReport, stockReport } from '@nutra/domain';
import { appContext, asCurrentUser } from '@/lib/session';
import { periodFrom } from '@/lib/period';

export const dynamic = 'force-dynamic';

const cell = (v: string | number) => {
  const s = String(v);
  // aspas e proteção contra fórmulas ao abrir no Excel/Sheets
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const money = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','));

export async function GET(req: NextRequest) {
  const ctx = await appContext();
  if (!ctx.permissions.has('reports.read')) return new NextResponse('Sem permissão', { status: 403 });
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const period = periodFrom(sp);
  const group = ['day', 'seller', 'product', 'estoque'].includes(sp.por ?? '') ? sp.por! : 'day';
  try {
    if (group === 'estoque') {
      const rows = await asCurrentUser((tx) => stockReport(tx, ctx.org.organizationId, period));
      const head = ['SKU', 'Produto', 'Vendidos', 'Receita (R$)', 'Cancelados', 'Devolvidos', 'Compras', 'Perdas', 'Ajustes', 'Saldo atual', 'Valor em estoque (R$)'];
      const body = rows.map((r) => [cell(r.sku), cell(r.name), r.sold, cell(money(r.revenueCents)), r.canceled, r.returned, r.purchased, r.losses, r.adjustments,
        r.tracked ? r.balance : '', cell(r.tracked ? money(r.stockValueCents) : '')].join(';'));
      return new NextResponse('\uFEFF' + [head.map(cell).join(';'), ...body].join('\r\n'), { headers: {
        'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
        'content-disposition': `attachment; filename="estoque-${period.from}-a-${period.to}.csv"`,
      } });
    }
    const { rows } = await asCurrentUser((tx) => salesReport(tx, ctx.org.organizationId, { ...period, group }));
    const head = ['Agrupamento', 'Pedidos', 'Itens', 'Total (R$)', 'Recebido (R$)'];
    const body = rows.map((r) => [cell(r.label), r.orders, r.quantity, cell(money(r.totalCents)), cell(money(r.receivedCents))].join(';'));
    const csv = '﻿' + [head.map(cell).join(';'), ...body].join('\r\n');
    return new NextResponse(csv, { headers: {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="vendas-${group}-${period.from}-a-${period.to}.csv"`,
    } });
  } catch (e) {
    console.error('[csv]', e);
    return new NextResponse('Não foi possível gerar o relatório.', { status: 400 });
  }
}
