import type { MetaDataset } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { Tone } from '@/components/ui/status-badge';
import { removeDatasetAction, saveDatasetAction } from './actions';

/** Envio automático das vendas confirmadas ao Facebook. Só vira "Conectado" depois que o Facebook aceita uma venda de verdade. */
export function SalesToFacebook({ d }: { d: MetaDataset | null }) {
  const form = (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-forest-600">
        <li>Abra o <a href="https://business.facebook.com/events_manager2" target="_blank" rel="noreferrer" className="font-semibold text-leaf-600 hover:underline">Gerenciador de Eventos</a> e escolha o conjunto de dados (pixel) usado na campanha.</li>
        <li>Copie o número de identificação dele.</li>
        <li>Em <b>Configurações</b>, na parte <b>API de Conversões</b>, clique em <b>Gerar token de acesso</b> e copie o código.</li>
        <li>Cole os dois aqui.</li>
      </ol>
      <ActionForm action={saveDatasetAction} submit="Conferir e guardar" className="space-y-3" reset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="label">Número do conjunto de dados<input name="datasetId" required inputMode="numeric" autoComplete="off" className="input mt-1" /></label>
          <label className="label">Código de acesso<input name="token" type="password" required autoComplete="off" className="input mt-1" /></label>
        </div>
      </ActionForm>
      <p className="text-xs text-forest-400">O código fica guardado em um cofre e não aparece mais na tela.</p>
    </div>
  );
  return (
    <section id="vendas-facebook" className="card scroll-mt-24 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-forest-900">Enviar vendas ao Facebook</h2>
        {!d ? <Tone tone="muted">Aguardando credenciais</Tone> : d.lastError ? <Tone tone="bad">Último envio falhou</Tone> : d.lastOkAt ? <Tone tone="ok">Conectado</Tone> : <Tone tone="warn">Aguardando a primeira venda</Tone>}
      </div>
      <p className="text-sm text-forest-500">Depois de ligado, cada venda confirmada vai sozinha em poucos minutos, com o valor do pedido. As confirmadas nos últimos 7 dias também vão. O cliente precisa ter telefone.</p>
      {d ? (
        <>
          <p className="text-sm text-forest-600">{d.name ?? 'Conjunto de dados'} · <span className="tabular-nums">{d.datasetId}</span>
            {d.sent > 0 && <> · {d.sent} venda(s) enviada(s) em 30 dias ({formatBRL(d.sentValueCents)})</>}
            {d.lastOkAt && <> · último envio aceito em {formatDateTime(d.lastOkAt)}</>}</p>
          {d.lastError && <p role="alert" className="break-words text-sm text-red-600">{d.lastError}</p>}
          <details><summary className="cursor-pointer text-sm font-semibold text-forest-600">Trocar ou desconectar</summary>
            <div className="mt-3 space-y-4">{form}
              <ActionForm action={removeDatasetAction} submit="Desconectar" submitClass="btn-secondary text-red-600" confirm="Desconectar? O código de acesso é apagado e as vendas param de ir até você colar outro." /></div></details>
        </>
      ) : form}
    </section>
  );
}
