import { z } from 'zod';
import { duration, MESSAGE_KINDS, timezone } from './common';

export const DISTRIBUTION_MODES = { sequential: 'Sequencial (um de cada vez)', least_load: 'Menor carga', random: 'Aleatória', weighted: 'Ponderada (por peso)' } as const;
export type DistributionMode = keyof typeof DISTRIBUTION_MODES;
export const REENTRY = { always: 'Sempre que o gatilho acontecer', once: 'Só uma vez por contato', after_end: 'Só quando a execução anterior terminou', cooldown: 'Depois de um intervalo' } as const;

/** Configurações do fluxo (versionadas junto com o desenho). */
export const flowSettings = z.object({
  channel: z.enum(['whatsapp', 'internal']).default('whatsapp'),
  priority: z.number().int().min(0).max(100).default(50),
  filters: z.object({
    tagsAny: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    excludeTags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    onlyWithoutAssignee: z.boolean().default(false),
  }).default({ tagsAny: [], excludeTags: [], onlyWithoutAssignee: false }),
  timezone,
  acceptedKinds: z.array(z.enum(MESSAGE_KINDS)).min(1).default(['text', 'button', 'interactive']),
  invalidLimit: z.number().int().min(1).max(10).default(3),
  inactivity: duration.nullable().default({ amount: 30, unit: 'm' }),
  messages: z.object({
    invalid: z.string().max(1000).default('Não entendi 🙂 Escolha uma das opções.'),
    inactivity: z.string().max(1000).default(''),
    closing: z.string().max(1000).default('Tudo bem! Se precisar, é só chamar.'),
  }).default({ invalid: 'Não entendi 🙂 Escolha uma das opções.', inactivity: '', closing: 'Tudo bem! Se precisar, é só chamar.' }),
  closeWords: z.array(z.string().trim().min(1).max(40)).max(20).default(['sair', 'encerrar', 'finalizar']),
  failure: z.object({
    transfer: z.boolean().default(true),
    departmentId: z.string().uuid().nullable().default(null),
    mode: z.enum(['sequential', 'least_load', 'random', 'weighted']).default('least_load'),
  }).default({ transfer: true, departmentId: null, mode: 'least_load' }),
  dedupMinutes: z.number().int().min(0).max(1440).default(5),
  reentry: z.enum(['always', 'once', 'after_end', 'cooldown']).default('after_end'),
  cooldownMinutes: z.number().int().min(1).max(43_200).default(1440),
  maxMessages: z.number().int().min(1).max(200).default(40),
  maxDurationHours: z.number().int().min(1).max(720).default(72),
  allowOrderCreation: z.boolean().default(false),
});
export type FlowSettings = z.infer<typeof flowSettings>;
export const defaultFlowSettings = (): FlowSettings => flowSettings.parse({});
