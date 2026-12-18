import Link from 'next/link';
import { listKits, listProducts, log123Status } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { QuickOrderForm, type CatalogItem } from './form';

export const metadata = { title: 'Lançar pedido' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('orders.create');
  const org = ctx.org.organizationId;
  const canSend = ctx.permissions.has('logistics.manage') || ctx.permissions.has('orders.manage');
  const [products, kits, l123] = await asCurrentUser(async (tx) => [await listProducts(tx, org, true), await listKits(tx, org, true),
    ctx.permissions.has('orders.read') || ctx.permissions.has('integrations.read') ? await log123Status(tx, org) : null] as const);
  const ship = !l123?.hasToken ? 'off' as const : l123.autoSend ? 'auto' as const : canSend ? 'ask' as const : 'off' as const;
  const stockOf = new Map(products.map((p) => [p.id, p.stock]));
  const kitStock = (items: { productId: string; quantity: number }[]) => {
    const qs = items.map((i) => { const s = stockOf.get(i.productId); return s === null || s === undefined ? null : Math.floor(s / i.quantity); });
    return qs.some((q) => q === null) ? null : Math.min(...(qs as number[]));
  };
  const catalog: CatalogItem[] = [
    ...kits.map((k) => ({ key: `k:${k.id}`, name: k.name, kind: 'Kit' as const, priceCents: k.priceCents, stock: kitStock(k.items) })),
    ...products.map((p) => ({ key: `p:${p.id}`, name: p.name, kind: 'Produto' as const, priceCents: p.priceCents, stock: p.stock })),
  ];
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader eyebrow="Meu painel" title="Lançar pedido" description="Preencha os dados do cliente, escolha o produto e pronto. O pedido entra confirmado, em seu nome, aguardando envio.">
        <Link href="/vendedor" className="btn-secondary">← Meu painel</Link>
      </PageHeader>
      {catalog.length === 0
        ? <EmptyState title="Nenhum produto ativo" text="O proprietário precisa cadastrar os produtos e kits antes." />
        : <QuickOrderForm catalog={catalog} ship={ship} />}
    </div>
  );
}
