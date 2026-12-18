import type { Log123Shipment } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { sendLog123Action, suspendLog123Action } from '../../rastreamento/actions';

const STATUS: Record<string, [string, string]> = {
  queued: ['Na fila', 'bg-amber-100 text-amber-800'], sending: ['Enviando', 'bg-amber-100 text-amber-800'], sent: ['Na 123log', 'bg-leaf-50 text-leaf-700'],
  error: ['Não enviado', 'bg-red-100 text-red-700'], suspending: ['Cancelando', 'bg-amber-100 text-amber-800'],
  suspended: ['Envio cancelado', 'bg-forest-50 text-forest-600'], canceled: ['Envio cancelado', 'bg-forest-50 text-forest-600'],
};
/** Situações da API da 123log (documentação de 18/12/2026). */
const REMOTE: Record<string, string> = {
  draft: 'Rascunho', awaiting_approval: 'Aguardando aprovação', validation_error: 'Erro de validação', pending: 'Pendente', in_delay: 'Aguardando',
  processing: 'Processando', preparation: 'Em separação', waiting_shipping: 'Preparando postagem', expedited: 'Expedido', done: 'Enviado',
  cancelled: 'Cancelado', suspended: 'Suspenso', returned: 'Devolvido', sample: 'Amostra',
};

export function Log123Card({ orderId, s, connected, canSend, canStop, born }: { orderId: string; s: Log123Shipment | null; connected: boolean; canSend: boolean; canStop: boolean; born: boolean }) {
  const st = s ? STATUS[s.status] : null;
  const again = !s || s.status === 'error' || s.status === 'canceled';
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-forest-900">123log {st && <span className={`badge ${st[1]}`}>{st[0]}</span>}</h2>
          <p className="mt-1 text-sm text-forest-600">
            {!s ? 'Este pedido ainda não foi para a separação.' : <><span className="font-mono">{s.number}</span>{s.remoteStatus && <> · {REMOTE[s.remoteStatus] ?? s.remoteStatus}</>}{s.nfe && ' · nota fiscal informada'}</>}
          </p>
          {s?.sentAt && <p className="text-xs text-forest-400">{born ? 'Lançado na 123log em' : 'Enviado em'} {formatDateTime(s.sentAt)}{s.checkedAt && <> · conferido em {formatDateTime(s.checkedAt)}</>}</p>}
          {s?.message && <p role="alert" className="mt-1 text-sm text-red-600">{s.message}</p>}
        </div>
        {again && canSend && connected && (
          <ActionForm action={sendLog123Action} submit={s ? 'Tentar de novo' : 'Enviar para a 123log'} confirm="Enviar este pedido para a 123log separar e postar?">
            <input type="hidden" name="orderId" value={orderId} />
          </ActionForm>
        )}
      </div>
      {s && ['queued', 'sending', 'sent'].includes(s.status) && canStop && connected && (
        <details className="rounded-xl border border-forest-100 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-red-700">Cancelar o envio</summary>
          <ActionForm action={suspendLog123Action} submit="Cancelar envio" submitClass="btn-secondary text-red-600" className="mt-3 space-y-2" confirm="Cancelar o envio na 123log? Depois de coletado pela transportadora, não dá mais.">
            <input type="hidden" name="orderId" value={orderId} />
            <label className="label">Motivo<input name="reason" required minLength={3} maxLength={255} className="input mt-1" /></label>
          </ActionForm>
        </details>
      )}
    </section>
  );
}
