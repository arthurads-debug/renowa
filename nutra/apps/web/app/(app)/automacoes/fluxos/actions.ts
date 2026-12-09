'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  addFlowSuppression, controlFlowSession, createFlow, createFlowWebhook, deleteAiAgent, deleteDepartment, deleteFlowCredential, deleteFlowWebhook, deleteKnowledgeDoc,
  duplicateFlow, importFlow, listAiAgents, listKnowledgeDocs, publishFlow, removeFlowSuppression, requirePermission as need, restoreFlowVersion, saveAiAgent,
  saveDepartment, saveFlowCredential, saveFlowDraft, saveFlowOrgSettings, saveKnowledgeDoc, setFlowStatus, setFlowWebhookEnabled, startFlowManual,
  updateFlowMeta, validateFlowDraft, type FlowStatus,
} from '@nutra/domain';
import { flows } from '@nutra/automation-engine';
import { flowGraph, flowSettings, type FlowValidation } from '@nutra/validation';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { asCurrentUser } from '@/lib/session';

const LIST = '/automacoes/fluxos';
const ed = (id: string) => `/automacoes/fluxos/${id}`;
const csv = (v: unknown) => String(v ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

// ---------------------------------------------------------------------
// Fluxos
// ---------------------------------------------------------------------
export async function createFlowAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try { id = await asCurrentUser((tx, c) => createFlow(tx, c.org.organizationId, { name: String(f.get('name') ?? '').trim() || 'Novo fluxo', template: String(f.get('template') ?? 'blank') })); }
  catch (e) { return toState(e); }
  revalidatePath(LIST);
  redirect(ed(id));
}
export async function duplicateFlowAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id: string;
  try { id = await asCurrentUser((tx, c) => duplicateFlow(tx, c.org.organizationId, String(f.get('flowId') ?? ''))); }
  catch (e) { return toState(e); }
  revalidatePath(LIST);
  redirect(ed(id));
}
export async function setFlowStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = String(f.get('flowId') ?? ''); const status = String(f.get('status') ?? '') as FlowStatus;
  const msg: Record<string, string> = { active: 'Fluxo ativado.', paused: 'Fluxo pausado: nenhuma mensagem sai até reativar.', archived: 'Fluxo arquivado.', draft: 'Fluxo restaurado do arquivo.' };
  return act((tx, c) => setFlowStatus(tx, c.org.organizationId, id, status), msg[status] ?? 'Atualizado.', [LIST, ed(id), '/automacoes']);
}
export async function updateFlowMetaAction(raw: { flowId: string; name: string; description: string; tags: string[] }): Promise<ActionState> {
  return act((tx, c) => updateFlowMeta(tx, c.org.organizationId, raw), 'Nome e descrição salvos.', [LIST, ed(raw.flowId)]);
}
/** Importa o arquivo exportado (o navegador lê o arquivo e manda o JSON). */
export async function importFlowAction(json: string): Promise<ActionState> {
  if (json.length > 800_000) return { ok: false, message: 'Arquivo grande demais.' };
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return { ok: false, message: 'O arquivo não é um JSON válido.' }; }
  try {
    const id = await asCurrentUser((tx, c) => importFlow(tx, c.org.organizationId, raw));
    revalidatePath(LIST);
    return { ok: true, message: 'Fluxo importado como rascunho. Confira credenciais e webhooks antes de publicar.', id };
  } catch (e) { return toState(e); }
}

/** Salvamento automático do rascunho. */
export async function saveDraftAction(raw: { flowId: string; rev: number; graph: unknown; settings: unknown }): Promise<{ ok: true; rev: number; savedAt: string } | { ok: false; message: string; conflict?: boolean }> {
  try {
    const r = await asCurrentUser((tx, c) => saveFlowDraft(tx, c.org.organizationId, raw));
    return { ok: true, rev: r.rev, savedAt: r.savedAt.toISOString() };
  } catch (e) {
    const st = toState(e);
    return { ok: false, message: st?.message ?? 'Não foi possível salvar.', conflict: /outra aba|outra pessoa/.test(st?.message ?? '') };
  }
}
export async function validateDraftAction(flowId: string): Promise<{ ok: true; validation: FlowValidation } | { ok: false; message: string }> {
  try { return { ok: true, validation: await asCurrentUser((tx, c) => validateFlowDraft(tx, c.org.organizationId, flowId)) }; }
  catch (e) { return { ok: false, message: toState(e)?.message ?? 'Falha ao validar.' }; }
}
export async function publishAction(raw: { flowId: string; rev: number; note: string }): Promise<{ ok: true; versionId: string } | { ok: false; message: string; validation?: FlowValidation }> {
  try {
    const r = await asCurrentUser((tx, c) => publishFlow(tx, c.org.organizationId, raw));
    if (!r.ok) return { ok: false, message: 'Corrija os erros antes de publicar.', validation: r.validation };
    revalidatePath(LIST); revalidatePath(ed(raw.flowId)); revalidatePath('/automacoes');
    return { ok: true, versionId: r.versionId };
  } catch (e) { return { ok: false, message: toState(e)?.message ?? 'Falha ao publicar.' }; }
}
export async function restoreVersionAction(_: ActionState, f: FormData): Promise<ActionState> {
  const flowId = String(f.get('flowId') ?? ''); const versionId = String(f.get('versionId') ?? '');
  try {
    const r = await asCurrentUser((tx, c) => restoreFlowVersion(tx, c.org.organizationId, { flowId, versionId }));
    if (!r.ok) return { ok: false, message: `A versão antiga não passa na validação de hoje: ${r.validation.issues.filter((i) => i.level === 'error').slice(0, 3).map((i) => i.message).join('; ')}` };
  } catch (e) { return toState(e); }
  revalidatePath(ed(flowId)); revalidatePath(LIST);
  return { ok: true, message: 'Versão restaurada e publicada como a mais nova.' };
}

// ---------------------------------------------------------------------
// Simulador (mesmo motor, nada sai do servidor)
// ---------------------------------------------------------------------
async function simLookups(): Promise<Parameters<typeof flows.simStart>[3]> {
  return {
    agent: (id) => asCurrentUser(async (tx, c) => (await listAiAgents(tx, c.org.organizationId)).find((a) => a.id === id) ?? null),
    knowledge: (ids) => asCurrentUser(async (tx, c) => (await listKnowledgeDocs(tx, c.org.organizationId)).filter((d) => ids.includes(d.id)).map((d) => ({ title: d.title, content: d.content }))),
  };
}
async function simCheck(graph: unknown, settings: unknown) {
  await asCurrentUser((tx, c) => need(tx, c.org.organizationId, 'automations.test'));
  if (JSON.stringify(graph ?? {}).length > 700_000) throw new Error('Fluxo grande demais para simular.');
  return { g: flowGraph.parse(graph), s: flowSettings.parse(settings ?? {}) };
}
type SimResult = { ok: true; state: flows.SimState } | { ok: false; message: string };
const simErr = (e: unknown): SimResult => ({ ok: false, message: e instanceof flows.FlowError ? e.message : (toState(e)?.message ?? 'Falha na simulação.') });

export async function simStartAction(raw: { graph: unknown; settings: unknown; triggerId?: string; text?: string; contact?: Partial<flows.SimContact>; forceFail?: string[] }): Promise<SimResult> {
  try {
    const { g, s } = await simCheck(raw.graph, raw.settings);
    return { ok: true, state: await flows.simStart(g, s, { triggerId: raw.triggerId, text: raw.text, contact: raw.contact, forceFail: raw.forceFail }, await simLookups()) };
  } catch (e) { return simErr(e); }
}
export async function simActAction(raw: { graph: unknown; settings: unknown; state: flows.SimState; action: flows.SimAction }): Promise<SimResult> {
  try {
    const { g, s } = await simCheck(raw.graph, raw.settings);
    if (JSON.stringify(raw.state).length > 1_500_000) return { ok: false, message: 'Simulação longa demais: reinicie.' };
    return { ok: true, state: await flows.simAct(g, s, raw.state, raw.action, await simLookups()) };
  } catch (e) { return simErr(e); }
}

// ---------------------------------------------------------------------
// Execuções
// ---------------------------------------------------------------------
export async function sessionControlAction(_: ActionState, f: FormData): Promise<ActionState> {
  const id = String(f.get('sessionId') ?? ''); const action = String(f.get('action') ?? '') as 'cancel' | 'pause' | 'resume' | 'retry';
  const msg = { cancel: 'Execução cancelada.', pause: 'Execução pausada.', resume: 'Execução retomada.', retry: 'Nova tentativa agendada: roda em até 1 minuto.' }[action] ?? 'Feito.';
  return act((tx, c) => controlFlowSession(tx, c.org.organizationId, id, action), msg, ['/automacoes/execucoes', `/automacoes/execucoes/${id}`]);
}
/** Na conversa: colocar o contato num fluxo com "Início manual". */
export async function startFlowAction(_: ActionState, f: FormData): Promise<ActionState> {
  const conv = String(f.get('conversationId') ?? '');
  return act((tx, c) => startFlowManual(tx, c.org.organizationId, String(f.get('flowId') ?? ''), conv), 'Contato colocado no fluxo. As mensagens saem em instantes.', [`/atendimentos/${conv}`]);
}

// ---------------------------------------------------------------------
// Credenciais e webhooks (segredo vai direto para o Vault; nunca volta para a tela)
// ---------------------------------------------------------------------
const CRED = '/automacoes/credenciais';
export async function saveCredentialAction(_: ActionState, f: FormData): Promise<ActionState> {
  const x = fields(f);
  return act((tx, c) => saveFlowCredential(tx, c.org.organizationId, { name: x.name, kind: x.kind, headerName: x.headerName ?? '', secret: f.get('secret'), allowedHosts: csv(x.allowedHosts) }),
    'Credencial guardada no cofre.', [CRED]);
}
export async function deleteCredentialAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => deleteFlowCredential(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Credencial apagada do cofre.', [CRED]);
}
export async function createWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => createFlowWebhook(tx, c.org.organizationId, String(f.get('name') ?? ''), String(f.get('credentialId') ?? '')), 'Endereço criado.', [CRED]);
}
export async function toggleWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => setFlowWebhookEnabled(tx, c.org.organizationId, String(f.get('id') ?? ''), f.get('enabled') === 'true'), 'Atualizado.', [CRED]);
}
export async function deleteWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => deleteFlowWebhook(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Endereço apagado.', [CRED]);
}

// ---------------------------------------------------------------------
// Agentes de IA e base de conhecimento
// ---------------------------------------------------------------------
const AG = '/automacoes/agentes';
export async function saveAgentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const x = fields(f);
  return act((tx, c) => saveAiAgent(tx, c.org.organizationId, {
    agentId: x.agentId || undefined, name: x.name, model: x.model, instructions: x.instructions, knowledgeIds: f.getAll('knowledgeIds').map(String),
    tools: f.getAll('tools').map(String), maxTokens: Number(x.maxTokens ?? 1500), timeoutSeconds: Number(x.timeoutSeconds ?? 45), onError: x.onError,
    handoffKeywords: csv(x.handoffKeywords), enabled: x.enabled === 'on' || x.enabled === 'true',
  }), 'Agente salvo.', [AG]);
}
export async function deleteAgentAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => deleteAiAgent(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Agente apagado.', [AG]);
}
export async function saveKnowledgeAction(_: ActionState, f: FormData): Promise<ActionState> {
  const x = fields(f);
  return act((tx, c) => saveKnowledgeDoc(tx, c.org.organizationId, { docId: x.docId || undefined, title: x.title, content: x.content }), 'Documento salvo.', [AG]);
}
export async function deleteKnowledgeAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => deleteKnowledgeDoc(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Documento apagado.', [AG]);
}

// ---------------------------------------------------------------------
// Configurações: limites, opt-out e setores
// ---------------------------------------------------------------------
const CFG = '/automacoes/configuracoes';
export async function saveOrgSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const x = fields(f);
  return act((tx, c) => saveFlowOrgSettings(tx, c.org.organizationId, {
    optOutWords: csv(x.optOutWords), maxPerContactPerDay: Number(x.maxPerContactPerDay ?? 30), quietStart: x.quietStart || null, quietEnd: x.quietEnd || null,
  }), 'Configurações salvas. Valem para as próximas mensagens.', [CFG]);
}
export async function saveDepartmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  const x = fields(f);
  const members = f.getAll('members').map(String).map((userId) => ({ userId, weight: Number(f.get(`weight_${userId}`) ?? 1) || 1 }));
  return act((tx, c) => saveDepartment(tx, c.org.organizationId, { departmentId: x.departmentId || undefined, name: x.name, mode: x.mode, members }), 'Setor salvo.', [CFG]);
}
export async function deleteDepartmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => deleteDepartment(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Setor apagado.', [CFG]);
}
export async function addSuppressionAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => addFlowSuppression(tx, c.org.organizationId, String(f.get('waId') ?? ''), String(f.get('reason') ?? '')), 'Número bloqueado para mensagens automáticas.', [CFG]);
}
export async function removeSuppressionAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => removeFlowSuppression(tx, c.org.organizationId, String(f.get('waId') ?? '')), 'Número liberado.', [CFG]);
}
