import { z } from 'zod';

/** Contratos dos fluxos (automações visuais). Usados pela tela, pelo motor e pelo simulador. */

export const FLOW_LIMITS = {
  nodes: 300, edges: 600, text: 4096, buttons: 3, buttonTitle: 20, listRows: 10, listTitle: 24, listDescription: 72, listButton: 20,
  caption: 1024, menuOptions: 20, typingMax: 25, variants: 10, conditions: 20, branches: 20, cases: 30, headers: 20,
  assignments: 30, fields: 30, categories: 20, keywords: 50, httpTimeoutMs: 15_000, httpBodyMax: 20_000, varName: 40,
  graphBytes: 600_000, stepsPerRun: 120, subflowDepth: 3,
} as const;

/** Id de node, porta e opção: curto, estável e seguro para usar em chave. */
export const flowId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'id inválido');
export const uuidOrNull = z.string().uuid().nullable().default(null);
export const varName = z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, 'use letras minúsculas, números e _ (ex.: cpf_cliente)');
export const varNameOpt = z.union([varName, z.literal('')]).default('');
export const tpl = (max: number = FLOW_LIMITS.text) => z.string().max(max, `até ${max} caracteres`).default('');
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora no formato HH:MM');
export const timezone = z.string().regex(/^[A-Za-z_]+\/[A-Za-z_]+(\/[A-Za-z_]+)?$/, 'fuso inválido').default('America/Belem');

export const DURATION_UNITS = ['s', 'm', 'h', 'd'] as const;
export const UNIT_MS: Record<(typeof DURATION_UNITS)[number], number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
export const UNIT_LABEL: Record<(typeof DURATION_UNITS)[number], string> = { s: 'segundos', m: 'minutos', h: 'horas', d: 'dias' };
export const duration = z.object({ amount: z.number().int().min(1).max(10_000), unit: z.enum(DURATION_UNITS) });
export type Duration = z.infer<typeof duration>;
export const durationMs = (d: Duration) => d.amount * UNIT_MS[d.unit];
/** Até 30 dias: esperas maiores viram configuração errada, não espera eterna. */
export const MAX_WAIT_MS = 30 * 86_400_000;

/** Opção com id estável: renomear ou reordenar não muda o id, e a conexão (porta `opt:<id>`) continua. */
export const option = (labelMax: number) => z.object({ id: flowId, label: z.string().trim().min(1, 'escreva o texto da opção').max(labelMax, `até ${labelMax} caracteres`) });

export const newId = (prefix = '') => `${prefix}${Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, 'x').padEnd(8, '0')}`;

export const MESSAGE_KINDS = ['text', 'image', 'audio', 'video', 'document', 'button', 'interactive', 'sticker', 'location', 'contacts', 'reaction', 'other'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** Texto comparável: sem acento, minúsculo, espaços simples. */
export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9@.,:/ -]+/g, ' ').replace(/\s+/g, ' ').trim();
