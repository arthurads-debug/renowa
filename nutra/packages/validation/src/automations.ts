/** Regras automáticas do WhatsApp. */
import { z } from 'zod';
import { opt } from './common';
import { uuid } from './organizations';

export const AUTOMATION_TRIGGERS = ['conversation.new', 'order.confirmed', 'order.logistics', 'order.financial'] as const;
export const AUTOMATION_ACTIONS = ['whatsapp', 'whatsapp_seller', 'task', 'notify'] as const;
export const AUTOMATION_VARS = ['nome', 'primeiro_nome', 'pedido', 'valor', 'rastreio', 'transportadora', 'vendedor', 'telefone', 'link_whatsapp', 'endereco', 'itens', 'recebido', 'a_receber'] as const;
const list = (v: unknown) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);
export const automationInput = z.object({
  automationId: opt(uuid),
  name: z.string().trim().min(2, 'dê um nome').max(120),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  triggerStatus: opt(z.string().regex(/^[a-z_]{2,40}$/)),
  action: z.enum(AUTOMATION_ACTIONS),
  message: opt(z.string().trim().max(1000)),
  template: opt(z.string().regex(/^[a-z0-9_]{1,512}\|[a-z]{2,3}(_[A-Z]{2})?$/, 'modelo inválido')),
  params: z.preprocess((v) => list(v).filter((x) => x !== ''), z.array(z.enum(AUTOMATION_VARS)).max(10)),
  dueHours: opt(z.coerce.number().int().min(0).max(720)),
}).superRefine((a, ctx) => {
  const wa = a.action === 'whatsapp' || a.action === 'whatsapp_seller';
  if (wa && !a.message && !a.template) ctx.addIssue({ code: 'custom', path: ['message'], message: 'escreva a mensagem ou escolha um modelo aprovado' });
  if (!wa && (!a.message || a.message.length < 2)) ctx.addIssue({ code: 'custom', path: ['message'], message: 'escreva o texto' });
  if ((a.trigger === 'order.logistics' || a.trigger === 'order.financial') && !a.triggerStatus) ctx.addIssue({ code: 'custom', path: ['triggerStatus'], message: 'escolha o estado do pedido' });
});
export const automationToggleInput = z.object({ automationId: uuid, enabled: z.enum(['true', 'false']).transform((v) => v === 'true') });
export const automationIdInput = z.object({ automationId: uuid });
