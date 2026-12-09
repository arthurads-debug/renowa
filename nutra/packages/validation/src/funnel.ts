import { z } from 'zod';

/**
 * Funil de automação no WhatsApp: passos ligados por "próximo".
 * Limites tirados da documentação oficial da Cloud API (lida em 2026-12-07, ver INTEGRATIONS.md):
 * - botões de resposta: até 3, título até 20 caracteres, corpo até 1024
 * - lista: até 10 opções, título da opção até 24, texto do botão até 20, corpo até 4096
 * - legenda de imagem/vídeo/documento até 1024 (áudio não tem legenda)
 * - "digitando…" some sozinho em até 25 s; a API só tem o tipo "text" (não existe "gravando áudio…")
 */
export const FUNNEL_LIMITS = {
  nodes: 80, text: 4096, buttonsMax: 3, buttonTitle: 20, listMax: 10, listTitle: 24, listButton: 20, buttonBody: 1024, caption: 1024, typingMax: 25, routesMax: 10, routeWords: 20,
} as const;
export const FUNNEL_TRIGGERS = ['new_conversation', 'ad', 'keyword', 'manual'] as const;
export const FUNNEL_UNITS = ['s', 'm', 'h', 'd'] as const;
export type FunnelUnit = (typeof FUNNEL_UNITS)[number];
export const UNIT_SECONDS: Record<FunnelUnit, number> = { s: 1, m: 60, h: 3600, d: 86400 };

const nodeId = z.string().regex(/^[a-z0-9]{1,24}$/);
const next = nodeId.nullable().default(null);
const pos = { x: z.number().finite().min(-5000).max(20000).default(0), y: z.number().finite().min(-5000).max(20000).default(0) };
const delay = z.object({ amount: z.number().int().min(1).max(10000), unit: z.enum(FUNNEL_UNITS) });

export const funnelNode = z.discriminatedUnion('type', [
  z.object({ id: nodeId, type: z.literal('text'), text: z.string().trim().min(1, 'escreva a mensagem').max(FUNNEL_LIMITS.text), typing: z.number().int().min(0).max(FUNNEL_LIMITS.typingMax).default(0), next, ...pos }),
  z.object({ id: nodeId, type: z.literal('media'), mediaId: z.string().uuid({ message: 'escolha o arquivo' }), caption: z.string().trim().max(FUNNEL_LIMITS.caption).default(''), typing: z.number().int().min(0).max(FUNNEL_LIMITS.typingMax).default(0), next, ...pos }),
  z.object({ id: nodeId, type: z.literal('wait'), amount: z.number().int().min(1).max(10000), unit: z.enum(FUNNEL_UNITS), next, ...pos }),
  z.object({
    id: nodeId, type: z.literal('question'), text: z.string().trim().min(1, 'escreva a pergunta').max(4096),
    options: z.array(z.object({ id: nodeId, label: z.string().trim().min(1, 'escreva o texto do botão').max(FUNNEL_LIMITS.listTitle), next })).min(1, 'a pergunta precisa de pelo menos 1 opção').max(FUNNEL_LIMITS.listMax),
    listButton: z.string().trim().max(FUNNEL_LIMITS.listButton).default('Ver opções'),
    otherNext: next, timeout: delay.nullable().default(null), timeoutNext: next, typing: z.number().int().min(0).max(FUNNEL_LIMITS.typingMax).default(0), ...pos,
  }),
  /** Aguardar resposta: espera qualquer mensagem do cliente; a resposta segue pelo caminho da palavra encontrada ou pelo "respondeu". */
  z.object({
    id: nodeId, type: z.literal('reply'),
    routes: z.array(z.object({
      id: nodeId,
      keywords: z.array(z.string().trim().min(1).max(60)).min(1, 'escreva pelo menos uma palavra no caminho').max(FUNNEL_LIMITS.routeWords),
      next,
    })).max(FUNNEL_LIMITS.routesMax).default([]),
    next, timeout: delay.nullable().default(null), timeoutNext: next, ...pos,
  }),
  z.object({ id: nodeId, type: z.literal('handoff'), note: z.string().trim().max(300).default(''), ...pos }),
  z.object({ id: nodeId, type: z.literal('end'), ...pos }),
]);
export type FunnelNode = z.infer<typeof funnelNode>;
export type FunnelNodeType = FunnelNode['type'];
export interface FunnelFlow { start: string | null; nodes: FunnelNode[] }

/** Para onde cada passo pode seguir (botões, "outra resposta", "sem resposta" e o próximo). */
export function nodeTargets(n: FunnelNode): string[] {
  switch (n.type) {
    case 'text': case 'media': case 'wait': return n.next ? [n.next] : [];
    case 'question': return [...n.options.map((o) => o.next), n.otherNext, n.timeoutNext].filter((x): x is string => !!x);
    case 'reply': return [...n.routes.map((o) => o.next), n.next, n.timeoutNext].filter((x): x is string => !!x);
    default: return [];
  }
}

export const funnelFlow = z.object({ start: nodeId.nullable(), nodes: z.array(funnelNode).max(FUNNEL_LIMITS.nodes, `no máximo ${FUNNEL_LIMITS.nodes} passos`) })
  .superRefine((f, ctx) => {
    const ids = new Set<string>();
    for (const n of f.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: 'custom', path: ['nodes'], message: 'passo repetido' });
      ids.add(n.id);
    }
    if (f.nodes.length && (!f.start || !ids.has(f.start))) ctx.addIssue({ code: 'custom', path: ['start'], message: 'escolha o primeiro passo' });
    f.nodes.forEach((n, i) => {
      for (const t of nodeTargets(n)) if (!ids.has(t)) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: 'liga a um passo que não existe' });
      if (n.type === 'reply' && new Set(n.routes.map((o) => o.id)).size !== n.routes.length) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: 'caminho repetido' });
      if (n.type === 'question') {
        const buttons = n.options.length <= FUNNEL_LIMITS.buttonsMax;
        const labels = new Set<string>();
        for (const o of n.options) {
          if (buttons && o.label.length > FUNNEL_LIMITS.buttonTitle) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: `"${o.label}": botão com no máximo ${FUNNEL_LIMITS.buttonTitle} letras` });
          const k = o.label.toLowerCase();
          if (labels.has(k)) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: 'duas opções com o mesmo texto' });
          labels.add(k);
        }
        if (buttons && n.text.length > FUNNEL_LIMITS.buttonBody) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: `pergunta com botões: no máximo ${FUNNEL_LIMITS.buttonBody} letras` });
        if (new Set(n.options.map((o) => o.id)).size !== n.options.length) ctx.addIssue({ code: 'custom', path: ['nodes', i], message: 'opção repetida' });
      }
    });
  });

const listOf = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\n]/) : []);
export const funnelInput = z.object({
  funnelId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(2, 'dê um nome ao funil').max(120),
  trigger: z.enum(FUNNEL_TRIGGERS),
  keywords: z.preprocess((v) => listOf(v).map((s) => String(s).trim().toLowerCase()).filter(Boolean), z.array(z.string().max(60)).max(30)),
  campaignIds: z.array(z.string().uuid()).max(50).default([]),
  adIds: z.array(z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/)).max(100).default([]),
  flow: funnelFlow,
}).superRefine((v, ctx) => {
  if (v.trigger === 'keyword' && v.keywords.length === 0) ctx.addIssue({ code: 'custom', path: ['keywords'], message: 'escreva pelo menos uma palavra-chave' });
});
export type FunnelInput = z.infer<typeof funnelInput>;
export const funnelToggleInput = z.object({ funnelId: z.string().uuid(), enabled: z.enum(['true', 'false']).transform((v) => v === 'true') });
export const funnelIdInput = z.object({ funnelId: z.string().uuid() });
export const funnelStartInput = z.object({ funnelId: z.string().uuid({ message: 'escolha o funil' }), conversationId: z.string().uuid() });

/** Mídia aceita (formatos e limites da Cloud API; envio de até 4 MB por causa do limite de upload do servidor). */
export const FUNNEL_MEDIA_MAX = 4 * 1024 * 1024;
export const FUNNEL_MEDIA_TYPES: Record<string, 'image' | 'audio' | 'video' | 'document'> = {
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image',
  'audio/ogg': 'audio', 'audio/opus': 'audio', 'audio/mpeg': 'audio', 'audio/mp4': 'audio', 'audio/aac': 'audio', 'audio/amr': 'audio', 'audio/x-m4a': 'audio',
  'video/mp4': 'video', 'video/3gpp': 'video',
  'application/pdf': 'document',
};
