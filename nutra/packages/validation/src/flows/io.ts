import { z } from 'zod';
import { flowGraph } from './graph';
import { flowSettings } from './settings';
import { DISTRIBUTION_MODES } from './settings';

/** Entradas das telas e da API dos fluxos (validadas antes do domínio). */
const uuid = z.string().uuid();
export const flowCreateInput = z.object({ name: z.string().trim().min(2, 'dê um nome').max(120), description: z.string().trim().max(500).default(''), template: z.string().max(60).default('blank') });
export const flowMetaInput = z.object({ flowId: uuid, name: z.string().trim().min(2, 'dê um nome').max(120), description: z.string().trim().max(500).default(''), tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]) });
export const flowDraftInput = z.object({ flowId: uuid, rev: z.number().int().min(0), graph: flowGraph, settings: flowSettings });
export const flowIdInput = z.object({ flowId: uuid });
export const flowPublishInput = z.object({ flowId: uuid, rev: z.number().int().min(0), note: z.string().trim().max(300).default('') });
export const flowRestoreInput = z.object({ flowId: uuid, versionId: uuid });
export const sessionIdInput = z.object({ sessionId: uuid });

/** Arquivo de exportação: só o desenho e as configurações (sem ids de cadastros sensíveis, sem segredos). */
export const FLOW_EXPORT_FORMAT = 'nutra.flow.v1';
export const flowExport = z.object({ format: z.literal(FLOW_EXPORT_FORMAT), name: z.string().trim().min(2).max(120), description: z.string().max(500).default(''), graph: flowGraph, settings: flowSettings });
export type FlowExport = z.infer<typeof flowExport>;

export const CREDENTIAL_KINDS = { bearer: 'Token (Authorization: Bearer)', header: 'Cabeçalho personalizado', basic: 'Usuário e senha (Basic)', hmac: 'Segredo de assinatura (HMAC)' } as const;
export const credentialInput = z.object({
  name: z.string().trim().min(2, 'dê um nome').max(80),
  kind: z.enum(['bearer', 'header', 'basic', 'hmac']),
  headerName: z.string().trim().regex(/^[A-Za-z0-9-]{0,60}$/, 'nome de cabeçalho inválido').default(''),
  secret: z.string().min(8, 'o segredo precisa de pelo menos 8 caracteres').max(4000),
  allowedHosts: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]{3,253}$/, 'domínio inválido')).max(20).default([]),
});

export const agentInput = z.object({
  agentId: uuid.optional(),
  name: z.string().trim().min(2, 'dê um nome').max(80),
  model: z.enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']).default('claude-opus-5-5'),
  instructions: z.string().trim().min(10, 'escreva as instruções do agente').max(20_000),
  knowledgeIds: z.array(uuid).max(20).default([]),
  tools: z.array(z.enum(['consultar_pedido', 'consultar_entrega', 'consultar_pagamento', 'criar_tarefa', 'salvar_dado', 'transferir_humano'])).max(10).default(['transferir_humano']),
  maxTokens: z.number().int().min(256).max(8000).default(1500),
  timeoutSeconds: z.number().int().min(5).max(120).default(45),
  onError: z.enum(['transfer', 'error_port']).default('transfer'),
  handoffKeywords: z.array(z.string().trim().min(1).max(40)).max(20).default(['atendente', 'humano', 'pessoa']),
  enabled: z.boolean().default(true),
});
export const knowledgeInput = z.object({ docId: uuid.optional(), title: z.string().trim().min(2).max(120), content: z.string().trim().min(10).max(100_000) });
export const departmentInput = z.object({
  departmentId: uuid.optional(), name: z.string().trim().min(2).max(60),
  mode: z.enum(Object.keys(DISTRIBUTION_MODES) as ['sequential', 'least_load', 'random', 'weighted']).default('least_load'),
  members: z.array(z.object({ userId: uuid, weight: z.number().int().min(1).max(100).default(1) })).max(100).default([]),
});
export const orgFlowSettingsInput = z.object({
  optOutWords: z.array(z.string().trim().min(1).max(40)).max(20).default(['parar', 'sair da lista', 'stop', 'descadastrar']),
  maxPerContactPerDay: z.number().int().min(1).max(200).default(30),
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
});
export type OrgFlowSettings = z.infer<typeof orgFlowSettingsInput>;
