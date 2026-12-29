/** Atendimentos do WhatsApp: filtros, responsável, status, notas e configurações (fase 3). */
import { z } from 'zod';
import { empty, opt } from './common';
import { uuid } from './organizations';

export const conversationFilter = z.object({
  box: z.preprocess(empty, z.enum(['mine', 'queue', 'open', 'pending', 'closed', 'all', 'zivechatz', 'attending', 'waiting']).default('mine')),
  assignee: opt(uuid),
  q: opt(z.string().trim().max(120)),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const conversationAssignInput = z.object({ conversationId: uuid, userId: opt(uuid), note: opt(z.string().trim().max(300)) });
export const conversationStatusInput = z.object({ conversationId: uuid, status: z.enum(['open', 'pending', 'closed']) });
export const conversationNoteInput = z.object({ conversationId: uuid, body: z.string().trim().min(1, 'escreva a nota').max(4000) });
export const conversationLinkInput = z.object({ conversationId: uuid, customerId: opt(uuid) });
export const conversationSettingsInput = z.object({
  mode: z.enum(['manual', 'round_robin', 'least_load']),
  keepPrevious: z.preprocess((v) => v === 'on' || v === 'true' || v === true, z.boolean()),
});
export const conversationAgentInput = z.object({
  userId: uuid,
  active: z.preprocess((v) => v === 'on' || v === 'true' || v === '1' || v === true, z.boolean()),
  maxOpen: z.coerce.number().int().min(1).max(500).default(40),
});
