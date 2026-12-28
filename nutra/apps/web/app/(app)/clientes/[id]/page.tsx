import Link from 'next/link';
import { notFound } from 'next/navigation';
import { customerConversation, DomainError, getCustomer, listOrders } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { PageHeader } from '@/components/ui/page-header';
import { isoDay } from '@/lib/period';
import { ActionForm } from '@/components/ui/action-form';
import { StatusBadge } from '@/components/ui/status-badge';
import { addAddressAction, removeAddressAction, savePrivateAction, updateCustomerAction } from '../actions';

export const metadata = { title: 'Cliente' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('customers.read');
  const { id } = await params;
  const org = ctx.org.organizationId;
  const data = await asCurrentUser(async (tx) => {
    const c = await getCustomer(tx, org, id);
    const orders = ctx.permissions.has('orders.read') ? (await listOrders(tx, org, { customerId: id, limit: 200 })).rows : null;
    const conversation = ctx.permissions.has('conversations.read') ? await customerConversation(tx, org, id) : null;
    return { ...c, orders, conversation };
  }).catch((e) => { if (e instanceof DomainError || (e as { name?: string }).name === 'ZodError') notFound(); throw e; });
  const { customer: c, private: priv, addresses, canPii, orders, conversation } = data;
  const canManage = ctx.permissions.has('customers.manage');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Cliente" title={c.name} description={`Cadastrado em ${formatDateTime(c.created_at)}`}>
        <Link href="/clientes" className="btn-secondary max-lg:hidden">← Clientes</Link>
        {conversation && <Link href={`/atendimentos/${conversation}`} className="btn-secondary">Ver conversa</Link>}
        {ctx.permissions.has('orders.create') && <Link href={`/pedidos/novo?cliente=${c.id}`} className="btn">Novo pedido</Link>}
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Dados de contato</h2>
          <ActionForm action={updateCustomerAction} submit={canManage ? 'Salvar' : null} submitClass={canManage ? 'btn' : 'hidden'} className="grid gap-3">
            <input type="hidden" name="id" value={c.id} />
            <fieldset disabled={!canManage} className="grid gap-3">
              <label className="label">Nome<input name="name" defaultValue={c.name} required className="input mt-1" /></label>
              <label className="label">WhatsApp / telefone<input name="phone" defaultValue={c.phone ?? ''} className="input mt-1" /></label>
              <label className="label">E-mail<input name="email" type="email" defaultValue={c.email ?? ''} className="input mt-1" /></label>
              <label className="label">Etiquetas<input name="tags" defaultValue={c.tags.join(', ')} className="input mt-1" /></label>
              <label className="label">Observações<textarea name="notes" rows={3} defaultValue={c.notes ?? ''} className="input mt-1" /></label>
            </fieldset>
          </ActionForm>
        </section>
        <section className="card">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Dados pessoais</h2>
          {!canPii ? <p className="text-sm text-forest-400">Seu cargo não tem acesso a CPF e endereços deste cliente.</p> : (
            <div className="space-y-6">
              <ActionForm action={savePrivateAction} submit={canManage ? 'Salvar dados pessoais' : null} submitClass={canManage ? 'btn' : 'hidden'} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="id" value={c.id} />
                <label className="label">CPF<input name="cpf" defaultValue={priv?.cpf ?? ''} inputMode="numeric" disabled={!canManage} className="input mt-1" /></label>
                <label className="label">Nascimento<input name="birthDate" type="date" disabled={!canManage}
                  defaultValue={priv?.birth_date ? isoDay(priv.birth_date) : ''} className="input mt-1" /></label>
              </ActionForm>
              <div>
                <h3 className="mb-2 font-semibold text-forest-900">Endereços</h3>
                {addresses.length === 0 && <p className="text-sm text-forest-400">Nenhum endereço cadastrado.</p>}
                <ul className="space-y-2">{addresses.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 rounded-xl border border-forest-100 p-3 text-sm">
                    <span><b>{a.label}</b>{a.is_default && <span className="badge ml-2 bg-lime-200 text-forest-800">principal</span>}<br />
                      {a.street}, {a.number}{a.complement ? ` – ${a.complement}` : ''} · {a.district} · {a.city}/{a.state} · CEP {String(a.zip).replace(/(\d{5})(\d{3})/, '$1-$2')}</span>
                    {canManage && <ActionForm action={removeAddressAction} submit="Remover" submitClass="max-lg:-my-2 max-lg:py-3 text-xs font-semibold text-red-600 hover:underline" inline confirm="Remover este endereço?">
                      <input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="addressId" value={a.id} /></ActionForm>}
                  </li>))}
                </ul>
                {canManage && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm font-semibold text-leaf-600">＋ Adicionar endereço</summary>
                    <ActionForm action={addAddressAction} submit="Adicionar endereço" reset className="mt-3 grid gap-3 sm:grid-cols-6">
                      <input type="hidden" name="customerId" value={c.id} />
                      <label className="label sm:col-span-2">Identificação<input name="label" placeholder="Principal" className="input mt-1" /></label>
                      <label className="label sm:col-span-2">CEP<input name="zip" required inputMode="numeric" className="input mt-1" /></label>
                      <label className="label sm:col-span-2">UF<input name="state" required maxLength={2} className="input mt-1 uppercase" /></label>
                      <label className="label sm:col-span-4">Rua<input name="street" required className="input mt-1" /></label>
                      <label className="label sm:col-span-2">Número<input name="number" required className="input mt-1" /></label>
                      <label className="label sm:col-span-2">Complemento<input name="complement" className="input mt-1" /></label>
                      <label className="label sm:col-span-2">Bairro<input name="district" required className="input mt-1" /></label>
                      <label className="label sm:col-span-2">Cidade<input name="city" required className="input mt-1" /></label>
                    </ActionForm>
                  </details>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
      {orders && (
        <section className="card overflow-x-auto">
          <h2 className="mb-3 text-lg font-bold text-forest-900">Pedidos ({orders.length})</h2>
          {orders.length === 0 ? <p className="text-sm text-forest-400">Nenhum pedido deste cliente.</p> : (
            <table className="table">
              <thead><tr><th>Pedido</th><th>Comercial</th><th>Logística</th><th>Financeiro</th><th className="text-right">Total</th><th>Criado</th></tr></thead>
              <tbody>{orders.map((o) => (
                <tr key={o.id}>
                  <td><Link href={`/pedidos/${o.id}`} className="font-semibold text-forest-900 hover:text-leaf-600">#{o.number}</Link></td>
                  <td><StatusBadge axis="commercial" status={o.commercial} /></td>
                  <td>{o.commercial === 'confirmed' ? <StatusBadge axis="logistics" status={o.logistics} /> : '—'}</td>
                  <td>{o.commercial === 'confirmed' ? <StatusBadge axis="financial" status={o.financial} /> : '—'}</td>
                  <td className="text-right tabular-nums">{formatBRL(o.totalCents)}</td>
                  <td className="whitespace-nowrap text-xs text-forest-400">{formatDateTime(o.createdAt)}</td>
                </tr>))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
