import { after } from 'next/server';
import { getDb, withService } from '@nutra/database';
import { attributeInbound, ingestInbound, ingestStatus, orgForPhoneNumber, recordReplyId } from '@nutra/domain';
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
 * Notificações (mensagens recebidas e status das enviadas). Assinatura obrigatória.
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
  try {
    await withService(getDb(), async (tx) => {
      const orgs = new Map<string, string | null>();
      const orgOf = async (id: string) => { if (!orgs.has(id)) orgs.set(id, await orgForPhoneNumber(tx, id)); return orgs.get(id)!; };
      for (const m of inbound) {
        const org = await orgOf(m.phoneNumberId);
        if (!org) continue;
        // Mensagem nova → atribuição (anúncio Click-to-WhatsApp ou código #XXXXX no texto). Reentrega não reatribui.
        if ((await ingestInbound(tx, org, m)) !== null) {
          if (m.replyId) await recordReplyId(tx, org, m.externalId, m.replyId);   // botão tocado numa pergunta do funil
          await attributeInbound(tx, org, m.waId, m.body, m.referral);
        }
      }
      for (const s of statuses) { const org = await orgOf(s.phoneNumberId); if (org) await ingestStatus(tx, org, s); }
    });
  } catch (e) {
    console.error('[whatsapp-webhook]', (e as Error).message);
    return text('error', 500);
  }
  // Automações (ex.: boas-vindas a conversa nova) rodam logo após responder à Meta
  if (inbound.length) after(() => drainEvents(2).catch((e) => console.error('[whatsapp drain]', (e as Error).message)));
  return text('ok', 200);
}
