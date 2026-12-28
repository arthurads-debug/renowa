import type { ZiveStatus } from '@nutra/domain';
import { formatDateTime, formatWa } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { chooseZiveAction, disconnectZiveAction, refreshZiveAction } from '@/app/(app)/admin/integracoes/actions';

const LOGIN = '/nutra/api/oauth/zivechatz';
const phone = (n: string | null) => (n ? formatWa(n.replace(/\D/g, '')) : '');

/** ZiveChatz: entrar, escolher o número e a vendedora, acompanhar e desconectar. */
export function ZivePanel({ st, people, canManage, isDemo, error, since }: { st: ZiveStatus | null; people: { userId: string; name: string }[]; canManage: boolean; isDemo: boolean; error?: string; since: string }) {
  const choose = st && canManage && !st.needsLogin;
  return (
    <>
      {error && <p role="alert" className="card border-red-100 bg-red-50 text-sm text-red-700">{error}</p>}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold text-forest-900">{st?.connectionId ? st.connectionName : 'Conexão com a ZiveChatz'}</h2>
            {st?.connectionId ? <>
              <p className="mt-0.5 text-sm text-forest-500">{phone(st.connectionNumber)}{st.sellerName && <> · conversas de <b className="text-forest-800">{st.sellerName}</b></>}</p>
              <p className="mt-1 text-sm text-forest-500"><b className="text-forest-800">{st.conversations}</b> conversa(s) no Nutra{!st.historyDone || st.pending ? ' · trazendo as anteriores…' : ''}</p>
              <p className="mt-1 text-xs text-forest-400">{st.lastOkAt ? `Última leitura: ${formatDateTime(st.lastOkAt)}` : 'Primeira leitura em andamento.'}</p>
            </> : <p className="mt-0.5 text-sm text-forest-500">{st ? 'Login feito. Falta escolher o número e a vendedora.' : 'Entre com o usuário da ZiveChatz. O Nutra não vê a sua senha.'}</p>}
            {st?.lastError && <p role="alert" className="mt-1 text-sm text-red-600">{st.lastError}</p>}
          </div>
          {canManage && !isDemo && (
            <div className="flex flex-wrap gap-2">
              {st?.connectionId && !st.needsLogin && <ActionForm action={refreshZiveAction} submit="Atualizar agora" submitClass="btn-secondary" />}
              <a href={LOGIN} className={!st || st.needsLogin ? 'btn' : 'btn-secondary'}>{st ? 'Entrar de novo' : 'Conectar ZiveChatz'}</a>
            </div>
          )}
        </div>
        {isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a contas reais.</p>
          : !canManage && <p className="text-sm text-forest-500">Só quem administra integrações conecta a ZiveChatz.</p>}
      </section>
      {choose && (
        <section className="card">
          <h2 className="font-semibold text-forest-900">Quais conversas trazer</h2>
          <ActionForm key={`${st.connectionId}${st.sellerId}${st.since}`} action={chooseZiveAction} submit={st.connectionId ? 'Salvar' : 'Trazer conversas'} className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="label">Número na ZiveChatz
                <select name="connectionId" required defaultValue={st.connectionId ?? ''} className="input mt-1"><option value="" disabled>Escolha</option>
                  {st.connections.map((c) => <option key={c.id} value={c.id}>{c.name}{c.number ? ` · ${phone(c.number)}` : ''}</option>)}</select></label>
              <label className="label">De quem são
                <select name="sellerId" required defaultValue={st.sellerId ?? ''} className="input mt-1"><option value="" disabled>Escolha</option>
                  {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select></label>
              <label className="label">Desde<input type="date" name="since" required defaultValue={st.since ?? since} className="input mt-1" /></label>
            </div>
            <p className="text-xs text-forest-500">Veem as conversas a pessoa escolhida e quem pode ver o atendimento de toda a equipe.</p>
          </ActionForm>
        </section>
      )}
      {st && canManage && (
        <details className="card"><summary className="cursor-pointer text-sm font-semibold text-forest-900">Desconectar</summary>
          <ActionForm action={disconnectZiveAction} submit="Desconectar" submitClass="btn-secondary text-red-600" className="mt-3 space-y-3" confirm="Desconectar a ZiveChatz? As conversas novas param de entrar.">
            <label className="flex items-start gap-3 text-sm text-forest-700"><input type="checkbox" name="erase" className="mt-0.5 h-4 w-4 accent-leaf-500" />
              <span><b className="text-forest-900">Apagar também as conversas que já vieram</b><span className="block text-forest-500">Some só do Nutra; na ZiveChatz continuam. Não dá para desfazer.</span></span></label>
          </ActionForm>
        </details>
      )}
    </>
  );
}
