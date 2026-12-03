import Link from 'next/link';
import { listCustomers } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { EmptyState, PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { Pager } from '@/components/ui/pager';
import { createCustomerAction } from './actions';

export const metadata = { title: 'Clientes' };
const LIMIT = 50;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; p?: string }> }) {
  const ctx = await requirePermission('customers.read');
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const { rows, total } = await asCurrentUser((tx) => listCustomers(tx, ctx.org.organizationId, { q: sp.q || undefined, limit: LIMIT, offset: (page - 1) * LIMIT }));
  const canManage = ctx.permissions.has('customers.manage');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Comercial" title="Clientes" description="Cadastro único de clientes. CPF e endereços ficam separados e só aparecem para quem tem permissão de dados pessoais." />
      {canManage && (
        <details className="card group">
          <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-forest-900">
            Novo cliente <span className="text-leaf-500 transition group-open:rotate-45">＋</span>
          </summary>
          <ActionForm action={createCustomerAction} submit="Cadastrar cliente" reset goTo="/clientes/:id" className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="label">Nome<input name="name" required minLength={2} className="input mt-1" /></label>
            <label className="label">WhatsApp / telefone<input name="phone" inputMode="tel" placeholder="(91) 99999-9999" className="input mt-1" /></label>
            <label className="label">E-mail<input name="email" type="email" className="input mt-1" /></label>
            <label className="label">Etiquetas (separadas por vírgula)<input name="tags" className="input mt-1" /></label>
            <label className="label sm:col-span-2">Observações<textarea name="notes" rows={2} className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}
      <form className="flex gap-2" role="search">
        <input name="q" defaultValue={sp.q} placeholder="Buscar por nome, telefone ou e-mail" className="input max-w-md" />
        <button className="btn-secondary">Buscar</button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title={sp.q ? 'Nenhum cliente encontrado' : 'Nenhum cliente ainda'} text={sp.q ? 'Tente outro termo de busca.' : canManage ? 'Cadastre o primeiro cliente acima.' : undefined} />
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Cliente</th><th>Contato</th><th>Etiquetas</th><th className="text-right">Pedidos</th><th className="text-right">Total confirmado</th><th>Cadastro</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td><Link href={`/clientes/${c.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">{c.name}</Link></td>
                <td className="text-xs">{c.phone ?? '—'}<div className="text-forest-400">{c.email}</div></td>
                <td>{c.tags.map((t) => <span key={t} className="badge mr-1 bg-forest-50 text-forest-600">{t}</span>)}</td>
                <td className="text-right tabular-nums">{c.ordersCount}</td>
                <td className="text-right tabular-nums">{formatBRL(c.totalCents)}</td>
                <td className="whitespace-nowrap text-xs text-forest-400">{formatDateTime(c.createdAt)}</td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} total={total} limit={LIMIT} params={{ q: sp.q }} />
    </div>
  );
}
