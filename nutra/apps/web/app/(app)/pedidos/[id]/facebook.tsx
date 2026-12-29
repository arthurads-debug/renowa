import Link from 'next/link';
import type { OrderConversion } from '@nutra/domain';
import { formatBRL, formatDateTime } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { sendConversionAction } from '../../trafego/actions';

/** Venda no Facebook: vai sozinha após a confirmação; aqui dá para adiantar, trocar o valor antes ou tentar de novo. Uma vez por pedido. */
export function FacebookCard({ orderId, c, totalCents, canConnect }: { orderId: string; c: OrderConversion; totalCents: number; canConnect: boolean }) {
  const sent = c.status === 'sent';
  return (
    <section className="card space-y-3">
      <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-forest-900">Facebook
        {sent && <span className="badge bg-leaf-50 text-leaf-700">Venda enviada</span>}
        {!sent && c.manual && c.status === 'failed' && <span className="badge bg-red-100 text-red-700">Não enviada</span>}
      </h2>
      {sent ? <p className="text-sm text-forest-600">O Facebook recebeu a venda com o valor de <b className="tabular-nums text-forest-900">{formatBRL(c.valueCents)}</b>{c.sentAt && <> em {formatDateTime(c.sentAt)}</>}.</p>
        : !c.configured && !c.block?.includes('sozinha') ? <p className="text-sm text-forest-600">Para enviar vendas ao Facebook, falta colar o código de acesso uma vez. Depois elas vão sozinhas.{' '}
          {canConnect && <Link href="/trafego/conexoes#vendas-facebook" className="font-semibold text-leaf-600 hover:underline">Conectar</Link>}</p>
        : c.block ? <p className="text-sm text-forest-500">{c.block}</p>
        : (
          <>
            {c.status !== 'failed' && <p className="text-sm text-forest-600">Esta venda vai sozinha em poucos minutos. Se quiser outro valor, envie agora.</p>}
            {c.manual && c.status === 'failed' && c.reason && <p role="alert" className="break-words text-sm text-red-600">{c.reason.replace(/ \(code .*$/s, '')}</p>}
            <ActionForm action={sendConversionAction} submit={c.status === 'failed' ? 'Tentar de novo' : 'Enviar agora'} className="space-y-3"
              confirm="Enviar esta venda ao Facebook? Vai uma vez só e não dá para desfazer.">
              <input type="hidden" name="orderId" value={orderId} />
              <label className="label">Valor da conversão (R$)
                <input name="valueCents" required inputMode="decimal" className="input mt-1" defaultValue={((c.manual && c.valueCents > 0 ? c.valueCents : totalCents) / 100).toFixed(2).replace('.', ',')} /></label>
            </ActionForm>
            <p className="text-xs text-forest-400">Vai o valor, a data e o telefone do cliente embaralhado (ninguém lê o número). O Facebook usa o telefone para tentar achar o anúncio; ele pode receber a venda e não achar.</p>
          </>
        )}
    </section>
  );
}
