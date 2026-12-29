import { after } from 'next/server';
import { getDb, withService } from '@nutra/database';
import { alertReceipt, attributeInbound, ingestEcho, ingestHistory, ingestInbound, ingestStatus, markWhatsappSync, orgForPhoneNumber, recordReplyId, syncContact } from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import { waWebhookSecrets } from '@/lib/wa-config';
import { drainEvents } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** Verificação do endpoint pelo painel da Meta. */
export async function GET(req: Request) {
  const token = (await waWebhookSecrets()).verifyToken;
  if (!token) return text('Aguardando credenciais', 503);
  const challenge = whatsapp.verifyChallenge(new URL(req.url).searchParams, token);
  return challenge ? text(challenge, 200) : text('forbidden', 403);
}

/**
 * Notificações (mensagens recebidas e status das enviadas; na coexistência, também as enviadas pelo app do celular,
 * o histórico importado e os contatos). Assinatura obrigatória.
 * Idempotente: a mesma mensagem reentregue não duplica (id do WhatsApp único por organização).
 * Erro interno → 500, para a Meta reenviar.
 */
export async function POST(req: Request) {
  const secret = (await waWebhookSecrets()).appSecret;
  if (!secret) return text('Aguardando credenciais', 503);
  const raw = await req.text();
  if (raw.length > 3_000_000) return text('payload too large', 413);
  if (!whatsapp.verifySignature(raw, req.headers.get('x-hub-signature-256'), secret)) return text('invalid signature', 401);
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return text('invalid json', 400); }
  const { inbound, statuses } = whatsapp.parseWebhook(payload);
  const coex = whatsapp.parseCoexistence(payload);
  try {
    await withService(getDb(), async (tx) => {
      const orgs = new Map<string, string | null>();
      const orgOf = async (id: string) => { if (!orgs.has(id)) orgs.set(id, await orgForPhoneNumber(tx, id)); return orgs.get(id)!; };
      for (const m of inbound) {
        const org = await orgOf(m.phoneNumberId);
        if (!org) continue;
        // Mensagem nova → atribuição (anúncio Click-to-WhatsApp ou código #XXXXX no texto). Reentrega não reatribui.
        if ((await ingestInbound(tx, org, m, m.phoneNumberId)) !== null) {
          if (m.replyId) await recordReplyId(tx, org, m.externalId, m.replyId);   // botão tocado numa pergunta do funil
          await attributeInbound(tx, org, m.waId, m.body, m.referral);
        }
      }
      for (const s of statuses) { const org = await orgOf(s.phoneNumberId); if (org) await ingestStatus(tx, org, s); else await alertReceipt(tx, s.externalId, s.status, s.error); } // sem empresa: pode ser o número de avisos
      // Coexistência: o que a atendente mandou pelo celular entra como mensagem de saída
      for (const e of coex.echoes) { const org = await orgOf(e.phoneNumberId); if (org) await ingestEcho(tx, org, e.phoneNumberId, e); }
      // Histórico antigo: só registra (sem automação, sem atribuição de campanha); chunks podem vir fora de ordem
      for (const h of coex.history) { const org = await orgOf(h.phoneNumberId); if (org) await ingestHistory(tx, org, h.phoneNumberId, h); }
      for (const g of coex.progress) {
        if (!(await orgOf(g.phoneNumberId))) continue;
        const status = g.declined ? 'declined' : g.error ? 'failed' : g.phase === 2 && g.progress === 100 ? 'done' : 'running';
        await markWhatsappSync(tx, g.phoneNumberId, 'history', status, g.progress, g.error);
      }
      for (const c of coex.contacts) { const org = await orgOf(c.phoneNumberId); if (org) await syncContact(tx, org, c); }
    });
  } catch (e) {
    console.error('[whatsapp-webhook]', (e as Error).message);
    return text('error', 500);
  }
  // Automações (ex.: boas-vindas a conversa nova) rodam logo após responder à Meta
  if (inbound.length) after(() => drainEvents(2).catch((e) => console.error('[whatsapp drain]', (e as Error).message)));
  return text('ok', 200);
}
