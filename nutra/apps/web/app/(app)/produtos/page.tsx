import Link from 'next/link';
import { listKits, listProducts } from '@nutra/domain';
import { formatBRL } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { Tone } from '@/components/ui/status-badge';
import { KitForm, ProductForm } from './forms';

export const metadata = { title: 'Produtos e kits' };

export default async function Page() {
  const ctx = await requirePermission('products.read');
  const org = ctx.org.organizationId;
  const [products, kits] = await asCurrentUser((tx) => Promise.all([listProducts(tx, org), listKits(tx, org)]));
  const canManage = ctx.permissions.has('products.manage');
  const active = products.filter((p) => p.active);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Logística" title="Produtos e kits" description="Preços em reais; o total dos pedidos é sempre recalculado pelo banco a partir deste cadastro." />
      {canManage && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Novo produto <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
          <div className="mt-4"><ProductForm /></div>
        </details>
      )}
      <section className="card overflow-x-auto p-0">
        <h2 className="px-5 pt-5 text-lg font-bold text-forest-900">Produtos ({products.length})</h2>
        {products.length === 0 ? <div className="p-5"><EmptyState title="Nenhum produto cadastrado" /></div> : (
          <table className="table mt-2">
            <thead><tr><th>SKU</th><th>Produto</th><th className="text-right">Preço</th><th className="text-right">Custo</th><th className="text-right">Margem</th><th className="text-right">Vendidos</th><th className="text-right">Estoque</th><th>Situação</th>{canManage && <th />}</tr></thead>
            <tbody>{products.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'opacity-60'}>
                <td className="font-mono text-xs">{p.sku}</td>
                <td className="font-semibold text-forest-900">{p.name}{p.description && <div className="text-xs font-normal text-forest-400">{p.description}</div>}</td>
                <td className="text-right tabular-nums">{formatBRL(p.priceCents)}</td>
                <td className="text-right tabular-nums text-forest-400">{formatBRL(p.costCents)}</td>
                <td className="text-right tabular-nums">{p.priceCents > 0 ? `${Math.round(((p.priceCents - p.costCents) / p.priceCents) * 100)}%` : '—'}</td>
                <td className="text-right tabular-nums">{p.sold}</td>
                <td className="text-right tabular-nums">{p.stock === null ? <span className="text-xs text-forest-300">sem contagem</span>
                  : <Link href={`/estoque?produto=${p.id}#p-${p.id}`} className={`font-semibold hover:underline ${p.stock <= 0 ? 'text-red-600' : 'text-forest-900'}`}>{p.stock}</Link>}</td>
                <td>{p.active ? <Tone tone="ok">Ativo</Tone> : <Tone tone="muted">Inativo</Tone>}</td>
                {canManage && <td><details><summary className="cursor-pointer text-xs font-semibold text-leaf-600">Editar</summary>
                  <div className="mt-3 text-left sm:min-w-[560px]"><ProductForm p={p} /></div></details></td>}
              </tr>))}
            </tbody>
          </table>
        )}
      </section>
      {canManage && active.length > 0 && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">Novo kit <span className="text-leaf-500 transition group-open:rotate-45">＋</span></summary>
          <div className="mt-4"><KitForm products={active} /></div>
        </details>
      )}
      <section className="card">
        <h2 className="mb-3 text-lg font-bold text-forest-900">Kits ({kits.length})</h2>
        {kits.length === 0 ? <p className="text-sm text-forest-400">Nenhum kit. {canManage && !active.length && 'Cadastre produtos ativos antes de montar kits.'}</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{kits.map((k) => (
            <li key={k.id} className={`rounded-2xl border border-forest-100 p-4 ${k.active ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-semibold text-forest-900">{k.name}</p><p className="font-mono text-xs text-forest-400">{k.sku}</p></div>
                <p className="text-lg font-extrabold text-forest-900">{formatBRL(k.priceCents)}</p>
              </div>
              <ul className="mt-2 text-sm text-forest-600">{k.items.map((i) => <li key={i.productId}>{i.quantity}× {i.name}</li>)}</ul>
              {canManage && <details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-leaf-600">Editar kit</summary>
                <div className="mt-3"><KitForm products={products} k={k} /></div></details>}
            </li>))}
          </ul>
        )}
      </section>
    </div>
  );
}
