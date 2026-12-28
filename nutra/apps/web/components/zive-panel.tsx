import type { ZiveStatus } from '@nutra/domain';
import { formatDateTime, formatWa } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { chooseZiveAction, disconnectZiveAction, funnelEndZiveAction, refreshZiveAction, saveZiveKeyAction } from '@/app/(app)/admin/integracoes/actions';

const phone = (n: string | null) => (n ? formatWa(n.replace(/\D/g, '')) : '');

const first = (s: string) => s.trim().split(/\s+/)[0]!.toLowerCase();

/** ZiveChatz: colar a chave, escolher o número e a vendedora, acompanhar e desconectar. */
export function ZivePanel({ st, people, canManage, isDemo, error, since }: { st: ZiveStatus | null; people: { userId: string; name: string }[]; canManage: boolean; isDemo: boolean; error?: string; since: string }) {
  const choose = st && canManage && !st.needsLogin;
  // sugestão: o número com o mesmo primeiro nome de alguém da equipe
  const guess = st ? st.connections.flatMap((c) => people.filter((p) => first(p.name) === first(c.name)).map((p) => ({ c: c.id, p: p.userId }))) : [];
  const hint = guess.length === 1 ? guess[0]! : null;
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
            </> : <p className="mt-0.5 text-sm text-forest-500">{st ? 'Chave aceita. Falta escolher o número e a vendedora.' : 'Cole a chave gerada na ZiveChatz. O Nutra só lê as conversas; não envia nem altera nada.'}</p>}
            {st?.lastError && <p role="alert" className="mt-1 text-sm text-red-600">{st.lastError}</p>}
          </div>
          {canManage && st?.connectionId && !st.needsLogin && <ActionForm action={refreshZiveAction} submit="Atualizar agora" submitClass="btn-secondary" />}
        </div>
        {isDemo ? <p className="rounded-xl bg-forest-50 px-3 py-2.5 text-sm text-forest-600">A organização de demonstração não se conecta a contas reais.</p>
          : !canManage && <p className="text-sm text-forest-500">Só quem administra integrações conecta a ZiveChatz.</p>}
        {canManage && !isDemo && (!st || st.needsLogin ? <KeyForm /> : <details><summary className="cursor-pointer text-sm font-semibold text-leaf-700">Trocar a chave</summary><div className="mt-3"><KeyForm /></div></details>)}
      </section>
      {choose && (
        <section className="card">
          <h2 className="font-semibold text-forest-900">Quais conversas trazer</h2>
          <ActionForm key={`${st.connectionId}${st.sellerId}${st.since}`} action={chooseZiveAction} submit={st.connectionId ? 'Salvar' : 'Trazer conversas'} className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="label">Número na ZiveChatz
                <select name="connectionId" required defaultValue={st.connectionId ?? hint?.c ?? ''} className="input mt-1"><option value="" disabled>Escolha</option>
                  {st.connections.map((c) => <option key={c.id} value={c.id}>{c.name}{c.number ? ` · ${phone(c.number)}` : ''}</option>)}</select></label>
              <label className="label">De quem são
                <select name="sellerId" required defaultValue={st.sellerId ?? hint?.p ?? ''} className="input mt-1"><option value="" disabled>Escolha</option>
                  {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select></label>
              <label className="label">Desde<input type="date" name="since" required defaultValue={st.since ?? since} className="input mt-1" /></label>
            </div>
            <p className="text-xs text-forest-500">Veem as conversas a pessoa escolhida e quem pode ver o atendimento de toda a equipe.</p>
          </ActionForm>
        </section>
      )}
      {choose && st.connectionId && (
        <section className="card">
          <h2 className="font-semibold text-forest-900">Quando começa o atendimento</h2>
          <p className="mt-0.5 text-sm text-forest-500">O cliente fica “Em atendimento” quando recebe a última mensagem do funil e, depois dela, a atendente escreve ou manda áudio. Se mudar o funil na ZiveChatz, troque o texto aqui.</p>
          <ActionForm key={st.funnelEnd ?? ''} action={funnelEndZiveAction} submit="Salvar" className="mt-3 space-y-2">
            <label className="label">Última mensagem do funil (o começo basta)
              <input name="text" required minLength={8} maxLength={300} defaultValue={st.funnelEnd ?? ''} placeholder="Copie da ZiveChatz" className="input mt-1" /></label>
            <p className="text-xs text-forest-500">{st.funnelLast ? `Último cliente que chegou ao fim: ${formatDateTime(st.funnelLast)}` : st.funnelEnd ? 'Nenhum cliente chegou a essa mensagem ainda.' : 'Sem esse texto, ninguém é marcado.'}</p>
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

function KeyForm() {
  return (
    <ActionForm action={saveZiveKeyAction} submit="Conectar" reset className="space-y-2 rounded-xl border border-forest-100 p-3">
      <label className="label">Chave de conexão da ZiveChatz
        <input name="key" type="password" autoComplete="off" spellCheck={false} required minLength={16} maxLength={4000} className="input mt-1" placeholder="Cole aqui a chave copiada" /></label>
      <p className="text-xs text-forest-500">A chave é testada na hora, vai para o cofre do banco e não aparece mais.</p>
    </ActionForm>
  );
}
