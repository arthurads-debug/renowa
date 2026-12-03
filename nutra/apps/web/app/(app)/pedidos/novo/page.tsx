import Link from 'next/link';
import { getCustomer, listActiveMembers, listCustomers, listKits, listProducts } from '@nutra/domain';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { OrderBuilder } from './builder';

export const metadata = { title: 'Novo pedido' };

export default async function Page({ searchParams }: { searchParams: Promise<{ cliente?: string; conversa?: string }> }) {
  const ctx = await requirePermission('orders.create');
  const { cliente, conversa } = await searchParams;
  const conversationId = conversa && /^[0-9a-f-]{36}$/i.test(conversa) ? conversa : undefined;
  const org = ctx.org.organizationId;
  const data = await asCurrentUser(async (tx) => {
    const [customers, products, kits] = await Promise.all([listCustomers(tx, org, { limit: 200 }), listProducts(tx, org, true), listKits(tx, org, true)]);
    const selected = cliente && customers.rows.some((c) => c.id === cliente) ? await getCustomer(tx, org, cliente) : null;
    const sellers = ctx.permissions.has('orders.manage') ? await listActiveMembers(tx, org) : [];
    return { customers: customers.rows, products, kits, selected, sellers };
  });
  const catalog = [
    ...data.products.map((p) => ({ key: `p:${p.id}`, label: p.name, priceCents: p.priceCents })),
    ...data.kits.map((k) => ({ key: `k:${k.id}`, label: `Kit · ${k.name}`, priceCents: k.priceCents })),
  ];
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Pedidos" title="Novo pedido" description={conversationId ? 'Pedido do atendimento: ao criar, ele fica ligado à conversa. O cliente precisa ser o mesmo do atendimento.' : "O pedido nasce como rascunho. Os valores oficiais são calculados pelo banco a partir do cadastro de produtos."}>
        <Link href="/pedidos" className="btn-secondary">← Pedidos</Link>
      </PageHeader>
      {data.customers.length === 0 ? <EmptyState title="Cadastre um cliente primeiro"><Link href="/clientes" className="btn">Ir para clientes</Link></EmptyState>
        : catalog.length === 0 ? <EmptyState title="Cadastre produtos ativos primeiro"><Link href="/produtos" className="btn">Ir para produtos</Link></EmptyState>
        : <OrderBuilder customers={data.customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone }))} catalog={catalog} sellers={data.sellers}
            customerId={data.selected?.customer.id ?? ''} addresses={(data.selected?.addresses ?? []).map((a) => ({ id: a.id as string, text: `${a.label}: ${a.street}, ${a.number} · ${a.city}/${a.state}`, isDefault: a.is_default as boolean }))}
            canPii={data.selected?.canPii ?? false} conversationId={conversationId} />}
    </div>
  );
}
