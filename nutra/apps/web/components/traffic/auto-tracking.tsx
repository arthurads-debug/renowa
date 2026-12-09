import Link from 'next/link';
import { formatBRL } from '@nutra/shared';

type Step = { ok: boolean; title: string; text: React.ReactNode; href?: string; cta?: string };

/**
 * Rastreio automático pela Meta: o cliente clica no anúncio e manda a primeira mensagem (texto, áudio, foto);
 * a Meta envia junto o ID do anúncio e o clique. O Nutra liga a conversa ao criativo, conjunto e campanha
 * e devolve a compra para a Meta quando o pedido é confirmado. Mostra o que já está pronto e o que falta.
 */
export function AutoTracking({ metaAds, whatsapp, adConversations, sent, sentValueCents, waitingReason }: {
  metaAds: { connected: boolean; accounts: string[]; error: string | null };
  whatsapp: { connected: boolean; numbers: string[] };
  adConversations: number; sent: number; sentValueCents: number; waitingReason: string | null;
}) {
  const steps: Step[] = [
    {
      ok: metaAds.connected && !metaAds.error, title: 'Meta Ads conectado',
      text: metaAds.error ?? (metaAds.connected ? `Gasto e nomes de campanha, conjunto e criativo chegam todo dia (${metaAds.accounts.join(', ')}).` : 'Conecte a conta de anúncios para saber o nome de cada criativo e o gasto.'),
      href: '/trafego/conexoes', cta: metaAds.connected && !metaAds.error ? undefined : 'Conectar',
    },
    {
      ok: whatsapp.connected, title: 'WhatsApp oficial conectado',
      text: whatsapp.connected
        ? `Recebendo mensagens de ${whatsapp.numbers.join(', ')}. Quem chega por anúncio já vem com o criativo.`
        : 'Sem ele, a Meta não tem como mandar o anúncio de cada conversa. Depende da verificação da empresa e da publicação do app; o número continua no celular.',
      href: '/admin/integracoes', cta: whatsapp.connected ? undefined : 'Ver integração',
    },
    {
      ok: sent > 0, title: 'Compra devolvida para a Meta',
      text: sent > 0
        ? `${sent} venda(s) enviada(s) nos últimos 30 dias (${formatBRL(sentValueCents)}). A Meta otimiza para quem compra.`
        : waitingReason ?? 'Começa sozinha na primeira venda confirmada de uma conversa que veio de anúncio.',
    },
  ];
  const ready = steps.every((s) => s.ok);
  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h2 className="text-lg font-bold text-forest-900">Rastreio automático pela Meta</h2>
          <p className="mt-1 text-sm text-forest-500">
            O cliente clica no anúncio e manda a primeira mensagem (texto, áudio ou foto). A Meta envia junto qual anúncio foi:
            o Nutra liga a conversa e o pedido ao criativo, ao conjunto e à campanha, e avisa a Meta quando a venda é confirmada. Ninguém precisa digitar nada.
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${ready ? 'bg-leaf-100 text-leaf-800' : 'bg-amber-50 text-amber-800'}`}>
          {ready ? 'Funcionando' : 'Falta configurar'}
        </span>
      </div>
      <ol className="grid gap-3 lg:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className={`flex gap-3 rounded-2xl border p-4 ${s.ok ? 'border-leaf-200 bg-leaf-50/40' : 'border-forest-100'}`}>
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${s.ok ? 'bg-leaf-500 text-white' : 'bg-forest-100 text-forest-500'}`}>
              {s.ok ? '✓' : i + 1}
            </span>
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-forest-900">{s.title}</p>
              <p className="mt-0.5 text-forest-500">{s.text}</p>
              {s.href && s.cta && <Link href={s.href} className="mt-2 inline-block text-xs font-semibold text-leaf-700 hover:underline">{s.cta} →</Link>}
            </div>
          </li>
        ))}
      </ol>
      {adConversations > 0 && (
        <p className="text-sm text-forest-600">No período, <b className="text-forest-900">{adConversations}</b> conversa(s) chegaram por anúncio com o criativo identificado.</p>
      )}
    </section>
  );
}
