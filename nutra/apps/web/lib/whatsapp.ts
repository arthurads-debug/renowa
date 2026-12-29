import 'server-only';
import { geocodeAddresses, geocodePending } from './geo-core';
import { syncAfterpay } from './afterpay-core';
import { syncLog123 } from './log123-core';
import { processNfe } from './focus-core';
import { getDb, withService, withUser, type Tx } from '@nutra/database';
import { dailyPulseCheck, integrationFailed, revenueTiersCheck, sendBegin, sendFinish, stopConversationFunnel, trackingWatch } from '@nutra/domain';
import { drainOnce } from '@nutra/events/outbox';
import { automationConsumer, flows, funnelConsumer, runFunnels } from '@nutra/automation-engine';
import { whatsapp } from '@nutra/integrations';
import type { Runner } from './ads';
import { capiConsumer, capiOrderEventsConsumer, sendConfirmedSales, sendPendingOrderEvents, sendPendingPurchases } from './capi';
import { pushConsumer } from './push';
import { flowAi } from './flow-ai';

export { waConfig, waConfigFor, waReady } from './wa-config';
import { waConfigFor } from './wa-config';

const detail = (e: unknown) => (e instanceof whatsapp.WaApiError ? `${e.message} (${e.detail})` : String((e as Error)?.message ?? e));

/** Envia a resposta digitada no atendimento. A gravação e o envio ficam em passos separados (HTTP fora da transação). */
export async function sendReply(run: Runner, org: string, conversationId: string, body: string): Promise<{ ok: boolean; message: string }> {
  const cfg = await waConfigFor(org);
  if (!cfg) return { ok: false, message: 'WhatsApp ainda não conectado: veja Administração › Integrações.' };
  const ticket = await run((tx) => sendBegin(tx, org, { conversationId, body }));
  if (!ticket.windowOpen) {
    await run((tx) => sendFinish(tx, org, ticket.messageId, null, 'Fora da janela de 24 h: só modelos aprovados podem ser enviados.'));
    return { ok: false, message: 'O cliente não escreve há mais de 24 h. O WhatsApp só aceita modelos aprovados nesse caso (use uma automação com modelo ou o aplicativo).' };
  }
  try {
    const numCfg = (await waConfigFor(org, ticket.phoneNumberId)) ?? cfg;   // token do número por onde a conversa sai
    const id = await whatsapp.waSendText(numCfg, ticket.phoneNumberId, ticket.waId, body.trim());
    await run((tx) => sendFinish(tx, org, ticket.messageId, id, null));
    // a atendente assumiu a conversa: o robô para de mandar mensagens
    await run((tx) => stopConversationFunnel(tx, org, conversationId, 'A atendente respondeu e assumiu a conversa')).catch(() => undefined);
    return { ok: true, message: 'Enviada.' };
  } catch (e) {
    console.error('[whatsapp send]', detail(e));
    const msg = e instanceof whatsapp.WaApiError ? e.message : 'Falha ao enviar. Tente de novo.';
    await run((tx) => sendFinish(tx, org, ticket.messageId, null, msg));
    if (e instanceof whatsapp.WaApiError && e.code === 190) await run((tx) => integrationFailed(tx, org, 'whatsapp_cloud', msg));
    return { ok: false, message: msg };
  }
}

/** Números que o token enxerga (contas descobertas pelo token ou a informada). */
export async function discoverNumbers(org: string, wabaHint?: string | null): Promise<{ numbers: whatsapp.WaNumber[]; error: string | null; wabas: string[] }> {
  const cfg = await waConfigFor(org);
  if (!cfg) return { numbers: [], error: null, wabas: [] };
  try {
    const wabas = new Set(await whatsapp.waDiscoverWabas(cfg).catch(() => [] as string[]));
    if (wabaHint) wabas.add(wabaHint);
    const numbers: whatsapp.WaNumber[] = [];
    for (const w of wabas) numbers.push(...await whatsapp.waListNumbers(cfg, w));
    return { numbers, error: null, wabas: [...wabas] };
  } catch (e) {
    console.error('[whatsapp numbers]', detail(e));
    return { numbers: [], error: e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível consultar o WhatsApp agora.', wabas: [] };
  }
}

/** Liga os webhooks do app à conta e confere o número (teste real antes de marcar como conectado). */
export async function prepareNumber(org: string, wabaId: string, phoneId: string): Promise<{ ok: boolean; message: string; display?: string }> {
  const cfg = await waConfigFor(org);
  if (!cfg) return { ok: false, message: 'Conecte o WhatsApp pelo botão "Conectar WhatsApp".' };
  try {
    const list = await whatsapp.waListNumbers(cfg, wabaId);
    const n = list.find((x) => x.id === phoneId);
    if (!n) return { ok: false, message: 'Esse número não pertence à conta informada.' };
    await whatsapp.waSubscribeApp(cfg, wabaId);
    return { ok: true, message: 'ok', display: n.display };
  } catch (e) {
    console.error('[whatsapp connect]', detail(e));
    return { ok: false, message: e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com o WhatsApp agora.' };
  }
}

export async function listTemplates(org: string, wabaId: string | null): Promise<whatsapp.WaTemplate[]> {
  const cfg = await waConfigFor(org);
  if (!cfg || !wabaId) return [];
  try { return (await whatsapp.waListTemplates(cfg, wabaId)).filter((t) => t.status === 'APPROVED'); }
  catch (e) { console.error('[whatsapp templates]', detail(e)); return []; }
}

/** Processa eventos pendentes (automações). Chamado pela rotina de cada minuto e após webhooks. */
export async function drainEvents(rounds = 4): Promise<{ published: number; failed: number; purchases?: { sent: number; waiting: number; failed: number }; funnels?: { runs: number; sent: number; failed: number }; flows?: flows.FlowRunResult; geo?: { located: number; failed: number }; street?: { located: number; missed: number }; tiers?: number; pulse?: number; afterpay?: { orgs: number; applied: number; failed: number }; nfe?: { done: number; failed: number }; log123?: { orgs: number; done: number; failed: number } }> {
  const db = getDb(); const consumers = [automationConsumer({ whatsapp: waConfigFor }), capiConsumer, capiOrderEventsConsumer, flows.flowConsumer(), funnelConsumer(), pushConsumer];
  let published = 0; let failed = 0;
  for (let i = 0; i < rounds; i++) {
    const r = await drainOnce(db, consumers);
    published += r.published; failed += r.failed;
    if (r.published + r.failed === 0) break;
  }
  // placar do meio-dia e das 18h (antes do resto, para chegar na hora; o aviso vai ao celular no próximo minuto)
  const pulse = await serviceRun((tx) => dailyPulseCheck(tx)).catch((e) => { console.error('[placar]', (e as Error).message); return undefined; });
  const untracked = await serviceRun((tx) => trackingWatch(tx)).catch((e) => { console.error('[rastreio]', (e as Error).message); return undefined; });
  if (pulse || untracked) await drainOnce(db, consumers).catch(() => undefined);
  // compras para a Meta: envio pela internet fora das transações; falha aqui não trava as automações
  const purchases = await sendPendingPurchases().catch((e) => { console.error('[capi]', (e as Error).message); return undefined; });
  // vendas sem clique do WhatsApp oficial: vão pelo telefone ao conjunto de dados, se a empresa ligou o envio
  await sendConfirmedSales().catch((e) => { console.error('[capi-vendas]', (e as Error).message); });
  // etapas do pedido (enviado, entregue, cancelado, devolvido): depois das compras, para a compra sair primeiro
  await sendPendingOrderEvents().catch((e) => { console.error('[capi-order]', (e as Error).message); });
  // funis: mensagens do robô (fora das transações; esperas longas voltam no próximo minuto)
  // mapa de vendas: CEPs dos pedidos enviados viram pontos (serviços públicos, poucos por rodada)
  const geo = await geocodePending(serviceRun).catch((e) => { console.error('[geo]', (e as Error).message); return undefined; });
  const funnels = await runFunnels({ run: serviceRun, whatsapp: waConfigFor }).catch((e) => { console.error('[funnels]', (e as Error).message); return undefined; });
  // fluxos de automação: esperas, respostas e agendamentos (estado no banco; ações internas com as permissões de quem publicou)
  const flowRuns = await flows.runFlows(flowDeps()).catch((e) => { console.error('[fluxos]', (e as Error).message); return undefined; });
  // faixas de faturamento: quem passou de uma faixa vira conquista e recebe o aviso
  const tiers = await serviceRun((tx) => revenueTiersCheck(tx)).catch((e) => { console.error('[faixas]', (e as Error).message); return undefined; });
  // AfterPay: histórico na primeira vez e conferência periódica do que mudou (cobre avisos perdidos do webhook)
  const afterpay = await syncAfterpay(serviceRun).catch((e) => { console.error('[afterpay]', (e as Error).message); return undefined; });
  // notas fiscais (Focus NFe): envia as pedidas, consulta as em processamento e cancela as pedidas
  const nfe = await processNfe(serviceRun).catch((e) => { console.error('[focus]', (e as Error).message); return undefined; });
  // 123log: envia os pedidos da fila, cancela os pedidos e consulta a entrega dos envios abertos
  const log123 = await syncLog123(serviceRun).catch((e) => { console.error('[123log]', (e as Error).name); return undefined; });
  // e o endereço completo vira o ponto na rua (OpenStreetMap: no máximo 3 por minuto, por último para não atrasar nada)
  const street = await geocodeAddresses(serviceRun).catch((e) => { console.error('[geo-rua]', (e as Error).message); return undefined; });
  return { published, failed, purchases, funnels, flows: flowRuns, geo, street, tiers, pulse, afterpay, nfe, log123 };
}

export const serviceRun: Runner = (fn) => withService(getDb(), fn);
/** Como a própria pessoa: valem as permissões e a RLS dela. */
export const userRun = <T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => withUser(getDb(), userId, fn);

/** Dependências do motor de fluxos (o simulador usa outras, de teste). */
export const flowDeps = (): flows.FlowDeps => ({
  run: serviceRun, runAs: (userId, fn) => withUser(getDb(), userId, fn), whatsapp: waConfigFor, ai: flowAi(), budgetMs: 40_000,
});
