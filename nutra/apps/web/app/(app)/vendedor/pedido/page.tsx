import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, findCustomerByPhone, getOrder, listKits, listOrderCreatives, listProducts, myDefaultCreative, orderAdOrigin, log123Status } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { draftChoice, type DraftValues } from './draft';
import { QuickOrderForm } from './form';

export const metadata = { title: 'Lançar pedido' };
export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ rascunho?: string }> }) {
  const ctx = await requirePermission('orders.create');
  const org = ctx.org.organizationId;
  const canSend = ctx.permissions.has('logistics.manage') || ctx.permissions.has('orders.manage');
  const [products, kits, l123, creatives, mine] = await asCurrentUser(async (tx) => [await listProducts(tx, org, true), await listKits(tx, org, true),
    ctx.permissions.has('orders.read') || ctx.permissions.has('integrations.read') ? await log123Status(tx, org) : null,
    ctx.permissions.has('orders.read') ? await listOrderCreatives(tx, org) : [], await myDefaultCreative(tx, org)] as const);
  const { rascunho } = await searchParams;
  let edit: DraftValues | undefined; let closed = false;
  if (rascunho) {
    const { d, c, ad } = await asCurrentUser(async (tx) => {
      const found = await getOrder(tx, org, rascunho);
      return { d: found, c: found.order.customerPhone ? await findCustomerByPhone(tx, org, found.order.customerPhone) : null, ad: await orderAdOrigin(tx, org, rascunho) };
    }).catch((e) => { if (e instanceof DomainError || (e as { name?: string }).name === 'ZodError') notFound(); throw e; });
    const o = d.order; const a = o.shippingAddress ?? {};
    if (!ctx.permissions.has('orders.manage') && o.sellerUserId !== ctx.user.id) notFound();
    closed = o.commercial !== 'draft';
    edit = { id: o.id, number: o.number, name: o.customerName ?? '', phone: o.customerPhone ?? '', cpf: c?.cpf ?? '', zip: a.zip ?? '', street: a.street ?? '', number_: a.number ?? '',
      complement: a.complement ?? '', district: a.district ?? '', city: a.city ?? '', state: a.state ?? '', notes: o.notes ?? '', totalCents: o.totalCents, cardFeeCents: o.cardFeeCents, method: o.paymentMethod, creative: ad,
      ...draftChoice(d.items, kits, products.map((p) => p.id)) };
  }
  const ship = !l123?.hasToken ? 'off' as const : l123.autoSend ? 'auto' as const : canSend ? 'ask' as const : 'off' as const;
  const stockOf = new Map(products.map((p) => [p.id, p.stock]));
  const kitStock = (items: { productId: string; quantity: number }[]) => {
    const qs = items.map((i) => { const s = stockOf.get(i.productId); return s === null || s === undefined ? null : Math.floor(s / i.quantity); });
    return qs.some((q) => q === null) ? null : Math.min(...(qs as number[]));
  };
  const kitOptions = kits.map((k) => ({ id: k.id, name: k.name, units: k.items.reduce((s, i) => s + i.quantity, 0), priceCents: k.priceCents, stock: kitStock(k.items), items: k.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) }))
    .sort((a, b) => a.units - b.units || a.name.localeCompare(b.name));
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader eyebrow="Meu painel" title={edit ? `Editar rascunho #${edit.number}` : 'Lançar pedido'} description={edit ? 'Mude o que precisar. Salve de novo como rascunho ou lance de vez.' : "Preencha os dados do cliente, escolha o kit e a forma de pagamento. O pedido entra confirmado, em seu nome, aguardando envio."}>
        {edit ? <Link href={`/pedidos/${edit.id}`} className="btn-secondary max-lg:hidden">← Voltar ao pedido</Link> : <Link href="/vendedor" className="btn-secondary max-lg:hidden">← Meu painel</Link>}
      </PageHeader>
      {kits.length + products.length === 0
        ? <EmptyState title="Nenhum produto ativo" text="O proprietário precisa cadastrar os produtos e kits antes." />
        : <QuickOrderForm key={edit?.id ?? 'novo'} edit={edit} closed={closed} creatives={creatives} mine={creatives.some((c) => c.key === mine) ? mine : null} kits={kitOptions} products={products.map((p) => ({ id: p.id, name: p.name, stock: p.stock }))} ship={ship} />}
    </div>
  );
}
