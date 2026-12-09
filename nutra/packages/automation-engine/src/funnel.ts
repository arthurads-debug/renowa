/**
 * Motor dos funis de WhatsApp.
 * - funnelConsumer: a cada mensagem recebida, responde a pergunta do funil em andamento ou inicia o funil certo (só banco).
 * - runFunnels: fora das transações, pega os contatos com algo a fazer, manda as mensagens pela Cloud API e grava o estado.
 *   Esperas curtas (até 20 s e "digitando…" de até 25 s) acontecem na hora; esperas longas voltam pela rotina de cada minuto.
 * - A ordem segue as ligações de cada passo (`next`, botões, caminhos da resposta, "sem resposta"), não a ordem da lista.
 */
import type { Tx } from '@nutra/database';
import {
  funnelClaim, funnelHandoff, funnelMediaCache, funnelMediaForSend, funnelOnInbound, funnelRunActive, funnelRunUpdate, funnelSendBegin, funnelStepLog,
  integrationFailed, sendFinish, type ClaimedRun, type FunnelRunStatus,
} from '@nutra/domain';
import type { InlineConsumer } from '@nutra/events/outbox';
import { whatsapp } from '@nutra/integrations';
import { FUNNEL_LIMITS, UNIT_SECONDS, type FunnelNode } from '@nutra/validation';

type QuestionNode = Extract<FunnelNode, { type: 'question' }>;
type ReplyNode = Extract<FunnelNode, { type: 'reply' }>;
export type ServiceRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface FunnelDeps {
  run: ServiceRunner; whatsapp: whatsapp.WaConfig | null | ((org: string, phoneNumberId?: string | null) => Promise<whatsapp.WaConfig | null>); fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>; now?: () => number; budgetMs?: number;
}
export interface FunnelRunResult { runs: number; sent: number; failed: number }

export function funnelConsumer(): InlineConsumer {
  return {
    name: 'funnels',
    handles: (type) => type === 'conversation.message_received',
    handler: async (tx, e) => {
      if (!e.organizationId) return;
      const p = e.payload as Record<string, unknown>;
      if (!p.conversation_id || p.message_id === undefined) return;
      await funnelOnInbound(tx, e.organizationId, String(p.conversation_id), Number(p.message_id), p.new_conversation === true);
    },
  };
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
export const buttonId = (q: { id: string }, o: { id: string }) => `${q.id}.${o.id}`;

/** Qual opção o cliente escolheu: botão tocado, texto igual ao botão, número da opção ou o texto do botão dentro da frase. */
export function matchOption(q: QuestionNode, replyId: string | null, text: string | null): QuestionNode['options'][number] | null {
  if (replyId) { const o = q.options.find((x) => buttonId(q, x) === replyId); if (o) return o; }
  const t = norm(text ?? '');
  if (!t) return null;
  const exact = q.options.find((o) => norm(o.label) === t);
  if (exact) return exact;
  if (/^\d{1,2}$/.test(t)) return q.options[Number(t) - 1] ?? null;
  const inside = q.options.filter((o) => { const l = norm(o.label); return l.length >= 2 && ` ${t} `.includes(` ${l} `); });
  return inside.length === 1 ? inside[0]! : null;
}

/** Caminho da resposta livre: o primeiro cuja palavra (ou frase) aparece inteira na mensagem, sem diferenciar acento e maiúscula. */
export function matchRoute(n: ReplyNode, text: string | null): ReplyNode['routes'][number] | null {
  const t = ` ${norm(text ?? '')} `;
  if (!t.trim()) return null;
  return n.routes.find((o) => o.keywords.some((k) => { const w = norm(k); return w.length > 0 && t.includes(` ${w} `); })) ?? null;
}

export function fillName(text: string, name: string | null): string {
  const nome = (name ?? '').trim();
  return text.replace(/\{\s*(nome|primeiro_nome)\s*\}/g, (_m, k: string) => (k === 'nome' ? nome : nome.split(/\s+/)[0] ?? '')).trim();
}

const errText = (e: unknown) => (e instanceof whatsapp.WaApiError ? e.message : String((e as Error)?.message ?? e)).slice(0, 900);

class Stop extends Error { constructor(public status: FunnelRunStatus, public detail: string, public node: string | null, public wakeAt: Date | null = null) { super(detail); } }

async function runOne(deps: FunnelDeps, r: ClaimedRun, started: number, counters: FunnelRunResult, uploads: Map<string, Promise<string>>): Promise<void> {
  const now = deps.now ?? Date.now; const sleep = deps.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms)));
  const budget = deps.budgetMs ?? 40_000; const f = deps.fetch;
  const nodes = new Map(r.flow.nodes.map((n) => [n.id, n] as const));
  let node = r.node; let status = r.status; let attempts = r.attempts; let hasReply = r.hasReply; let clearReply = false;
  const log = (n: string, kind: string, st: 'done' | 'skipped' | 'failed', detail: string | null) => deps.run((tx) => funnelStepLog(tx, r.runId, n, kind, st, detail));
  const save = (s: FunnelRunStatus, detail: string | null, wakeAt: Date | null = null) =>
    deps.run((tx) => funnelRunUpdate(tx, r.runId, { node, status: s, wakeAt, attempts, clearReply, detail }));
  const cfg = typeof deps.whatsapp === 'function' ? await deps.whatsapp(r.org, r.phoneNumberId).catch(() => null) : deps.whatsapp;

  const windowOpen = () => !!r.lastInboundAt && r.lastInboundAt.getTime() > now() - 24 * 3600 * 1000;
  const typing = async (seconds: number) => {
    if (!seconds || !r.lastInboundWamid || !cfg || !r.phoneNumberId) return;
    const ms = Math.min(seconds, FUNNEL_LIMITS.typingMax) * 1000;   // a Meta apaga o indicador em 25 s
    if (now() - started + ms > budget) throw new Stop('running', 'continua no próximo minuto', node, new Date(now()));
    await whatsapp.waTyping(cfg, r.phoneNumberId, r.lastInboundWamid, f).catch(() => undefined);   // só aparência: falha não impede a mensagem
    await sleep(ms);
  };
  /** Grava no atendimento, envia e confirma; erros temporários voltam a tentar no próximo minuto. */
  const deliver = async (n: FunnelNode, kind: string, preview: string, send: () => Promise<string>) => {
    if (!(await deps.run((tx) => funnelRunActive(tx, r.runId)))) throw new Stop('stopped', 'parado', node);
    if (!windowOpen()) throw new Stop('failed', 'Passaram mais de 24 h desde a última mensagem do cliente: o WhatsApp não aceita mensagens livres.', n.id);
    const mid = await deps.run((tx) => funnelSendBegin(tx, r.org, r.conversationId, kind, preview));
    try {
      const wamid = await send();
      await deps.run((tx) => sendFinish(tx, r.org, mid, wamid, null));
      counters.sent++;
    } catch (e) {
      await deps.run((tx) => sendFinish(tx, r.org, mid, null, errText(e))).catch(() => undefined);
      if (e instanceof whatsapp.WaApiError && !e.permanent) throw new Stop('running', `${e.message} Tenta de novo em 1 minuto.`, n.id, new Date(now() + 60_000));
      if (e instanceof whatsapp.WaApiError && e.code === 190) await deps.run((tx) => integrationFailed(tx, r.org, 'whatsapp_cloud', e.message)).catch(() => undefined);
      await log(n.id, kind === 'interactive' ? 'question' : kind === 'text' ? 'text' : 'media', 'failed', errText(e));
      throw new Stop('failed', errText(e), n.id);
    }
  };
  const ask = async (q: QuestionNode, prefix = '') => {
    await typing(q.typing);
    const body = fillName(prefix + q.text, r.contactName);
    const preview = `${body}\n${q.options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`;
    await deliver(q, 'interactive', preview, () => whatsapp.waSendInteractive(cfg!, r.phoneNumberId!, r.waId, body, q.options.map((o) => ({ id: buttonId(q, o), title: o.label })), q.listButton, f));
    await log(q.id, 'question', 'done', null);
  };

  try {
    if (!cfg || !r.phoneNumberId) throw new Stop('failed', 'WhatsApp não conectado (falta o token no servidor ou o número em Integrações).', node);
    for (let guard = 0; guard < 40; guard++) {
      const n = node ? nodes.get(node) : undefined;
      if (!n) throw new Stop('done', 'Fim do funil', node);
      if (now() - started > budget) throw new Stop('running', 'continua no próximo minuto', node, new Date(now()));
      switch (n.type) {
        case 'text': {
          await typing(n.typing);
          const text = fillName(n.text, r.contactName);
          await deliver(n, 'text', text, () => whatsapp.waSendText(cfg, r.phoneNumberId!, r.waId, text, f));
          await log(n.id, 'text', 'done', null);
          node = n.next; status = 'running'; break;
        }
        case 'media': {
          const m = await deps.run((tx) => funnelMediaForSend(tx, n.mediaId, r.phoneNumberId!));
          if (!m) { await log(n.id, 'media', 'skipped', 'Arquivo apagado: passo pulado.'); node = n.next; break; }
          // o mesmo arquivo sobe uma vez só, mesmo com vários contatos no mesmo lote
          const upload = () => {
            const key = `${n.mediaId}:${r.phoneNumberId}`;
            let up = uploads.get(key);
            if (!up) {
              up = whatsapp.waUploadMedia(cfg, r.phoneNumberId!, m.data!, m.mime, m.fileName, f)
                .then(async (wa) => { await deps.run((tx) => funnelMediaCache(tx, n.mediaId, r.phoneNumberId!, wa)); return wa; });
              up.catch(() => uploads.delete(key));
              uploads.set(key, up);
            }
            return up;
          };
          // sobe antes do indicador: assim o áudio chega logo que o "digitando…" acaba (se falhar, tenta de novo no envio)
          let waMedia = m.waMediaId;
          if (!waMedia && n.typing > 0) waMedia = await upload().catch(() => null);
          await typing(n.typing);
          const caption = fillName(n.caption, r.contactName);
          await deliver(n, m.kind, caption || `[${m.kind}] ${m.fileName}`, async () =>
            whatsapp.waSendMedia(cfg, r.phoneNumberId!, r.waId, m.kind, waMedia ?? await upload(), { caption, fileName: m.fileName, voice: m.voice }, f));
          await log(n.id, 'media', 'done', m.fileName);
          node = n.next; status = 'running'; break;
        }
        case 'wait': {
          if (status === 'waiting_time') { node = n.next; status = 'running'; await log(n.id, 'wait', 'done', null); break; }
          const ms = n.amount * UNIT_SECONDS[n.unit] * 1000;
          if (ms <= 20_000 && now() - started + ms <= budget) { await sleep(ms); await log(n.id, 'wait', 'done', null); node = n.next; break; }
          throw new Stop('waiting_time', 'Esperando', n.id, new Date(now() + ms));
        }
        case 'question': {
          if (status !== 'waiting_reply') {
            await ask(n);
            const wake = n.timeout ? new Date(now() + n.timeout.amount * UNIT_SECONDS[n.timeout.unit] * 1000) : null;
            attempts = 0;
            throw new Stop('waiting_reply', 'Esperando a resposta', n.id, wake);
          }
          if (hasReply) {
            const o = matchOption(n, r.replyId, r.replyText);
            clearReply = true; hasReply = false;
            if (o) { await log(n.id, 'answer', 'done', o.label); node = o.next; status = 'running'; attempts = 0; if (!node) throw new Stop('done', `Escolheu "${o.label}"`, n.id); break; }
            if (n.otherNext) { await log(n.id, 'answer', 'done', `Outra resposta: ${(r.replyText ?? '').slice(0, 200)}`); node = n.otherNext; status = 'running'; attempts = 0; break; }
            attempts++;
            if (attempts < 2) {
              await log(n.id, 'answer', 'skipped', `Não entendeu: ${(r.replyText ?? '').slice(0, 200)}`);
              await ask(n, 'Não entendi 🙂 Toque em uma das opções:\n\n');
              throw new Stop('waiting_reply', 'Esperando a resposta', n.id, r.wakeAt && r.wakeAt.getTime() > now() ? r.wakeAt : null);
            }
            await log(n.id, 'answer', 'skipped', 'Não respondeu com uma das opções: passou para a atendente.');
            await deps.run((tx) => funnelHandoff(tx, r.runId, 'O cliente não escolheu uma das opções.'));
            throw new Stop('handed_off', 'Não escolheu uma das opções', n.id);
          }
          // passou o tempo sem resposta
          await log(n.id, 'answer', 'skipped', 'Sem resposta no prazo');
          if (!n.timeoutNext) throw new Stop('done', 'O cliente não respondeu', n.id);
          node = n.timeoutNext; status = 'running'; break;
        }
        case 'reply': {
          if (status !== 'waiting_reply') {
            await log(n.id, 'wait', 'done', 'Esperando a resposta do cliente');
            const wake = n.timeout ? new Date(now() + n.timeout.amount * UNIT_SECONDS[n.timeout.unit] * 1000) : null;
            attempts = 0;
            throw new Stop('waiting_reply', 'Esperando a resposta do cliente', n.id, wake);
          }
          if (hasReply) {
            clearReply = true; hasReply = false;
            const route = matchRoute(n, r.replyText);
            await log(n.id, 'answer', 'done', (r.replyText ?? '').trim().slice(0, 200) || 'Mensagem sem texto');
            node = route ? route.next : n.next; status = 'running'; attempts = 0;
            if (!node) throw new Stop('done', 'O cliente respondeu', n.id);
            break;
          }
          await log(n.id, 'answer', 'skipped', 'Sem resposta no prazo');
          if (!n.timeoutNext) throw new Stop('done', 'O cliente não respondeu', n.id);
          node = n.timeoutNext; status = 'running'; break;
        }
        case 'handoff': {
          await deps.run((tx) => funnelHandoff(tx, r.runId, n.note));
          await log(n.id, 'handoff', 'done', n.note || null);
          throw new Stop('handed_off', 'Passou para a atendente', n.id);
        }
        case 'end': {
          await log(n.id, 'end', 'done', null);
          throw new Stop('done', 'Fim do funil', n.id);
        }
      }
    }
    throw new Stop('failed', 'O funil passou por passos demais seguidos (verifique se há um caminho em círculo sem espera).', node);
  } catch (e) {
    if (!(e instanceof Stop)) {
      console.error('[funnel]', errText(e));
      await save('running', 'Erro interno: tenta de novo em 1 minuto.', new Date(now() + 60_000)).catch(() => undefined);
      counters.failed++;
      return;
    }
    if (e.detail === 'parado') return;                     // a equipe parou o funil enquanto ele rodava
    node = e.node;
    if (e.status === 'failed') counters.failed++;
    await save(e.status, e.detail, e.wakeAt);
  }
}

/** Processa os funis com algo a fazer agora. Chamado após o webhook e pela rotina de cada minuto. */
export async function runFunnels(deps: FunnelDeps, limit = 20): Promise<FunnelRunResult> {
  const now = deps.now ?? Date.now; const started = now();
  const counters: FunnelRunResult = { runs: 0, sent: 0, failed: 0 };
  const claimed = await deps.run((tx) => funnelClaim(tx, limit));
  const uploads = new Map<string, Promise<string>>();
  // cada contato em sequência; contatos diferentes em paralelo (o "digitando" de um não segura os outros)
  await Promise.all(claimed.map(async (r) => { counters.runs++; await runOne(deps, r, started, counters, uploads); }));
  return counters;
}
