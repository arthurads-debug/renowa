import { z } from 'zod';
import { GOAL_METRICS, PAYABLE_CATEGORIES, PAYMENT_METHODS, ROLE_KEYS, parseBRL, type GoalMetric, type RoleKey } from '@nutra/shared';

export const slug = z.string().trim().toLowerCase().min(2).max(60).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use letras minúsculas, números e hífens');
export const uuid = z.string().uuid();
export const roleKey = z.enum(ROLE_KEYS as [RoleKey, ...RoleKey[]]);

export const createOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  slug,
});
export const updateOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); return true; } catch { return false; } }, 'fuso inválido'),
});
export const createOperationInput = z.object({ name: z.string().trim().min(2).max(120), slug });
export const addMemberInput = z.object({ email: z.string().trim().email().max(254), role: roleKey });
export const changeRoleInput = z.object({ membershipId: uuid, role: roleKey });
export const memberStatusInput = z.object({ membershipId: uuid, status: z.enum(['active', 'suspended']) });
export const auditFilter = z.object({
  entityType: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  actorUserId: uuid.optional(),
  before: z.coerce.number().int().positive().optional(),   // cursor = id
  limit: z.coerce.number().int().min(1).max(200).default(50),
});


// ---------------------------------------------------------------------
// Fases 2, 8 e 9
// ---------------------------------------------------------------------

const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess(empty, s.optional());
const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : v);

/** Valor em reais digitado ("1.234,56") → centavos inteiros. */
export const brl = z.preprocess((v) => (v === null || v === undefined || v === '' ? 0 : v), z.union([z.number(), z.string()]))
  .transform((v, ctx) => {
    try { return typeof v === 'number' ? (Number.isSafeInteger(v) ? v : (() => { throw new Error(); })()) : parseBRL(v); }
    catch { ctx.addIssue({ code: 'custom', message: 'valor inválido' }); return z.NEVER; }
  })
  .refine((v) => v >= 0, 'não pode ser negativo');

export const phoneBR = z.preprocess(digits, z.string().regex(/^[0-9]{10,13}$/, 'telefone com DDD (10 a 13 dígitos)'))
  .transform((v) => (v.length <= 11 ? `+55${v}` : `+${v}`));
export const cpf = z.preprocess(digits, z.string().length(11, 'CPF com 11 dígitos')).refine(isValidCpf, 'CPF inválido');

export function isValidCpf(v: string): boolean {
  if (!/^\d{11}$/.test(v) || /^(\d)\1{10}$/.test(v)) return false;
  const d = v.split('').map(Number);
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += d[i]! * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === d[9] && dv(10) === d[10];
}

export const customerInput = z.object({
  name: z.string().trim().min(2).max(160),
  phone: opt(phoneBR),
  email: opt(z.string().trim().toLowerCase().email().max(254)),
  notes: opt(z.string().trim().max(4000)),
  tags: z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((t) => t.trim()).filter(Boolean) : v ?? []), z.array(z.string().max(40)).max(20)),
});
export const customerPrivateInput = z.object({
  cpf: opt(cpf),
  birthDate: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
});
export const addressInput = z.object({
  label: z.preprocess(empty, z.string().trim().max(40).default('Principal')),
  zip: z.preprocess(digits, z.string().length(8, 'CEP com 8 dígitos')),
  street: z.string().trim().min(2).max(200),
  number: z.string().trim().min(1).max(20),
  complement: opt(z.string().trim().max(120)),
  district: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF com 2 letras'),
});
export const customerFilter = z.object({ q: opt(z.string().trim().max(100)), limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });

const sku = z.string().trim().regex(/^[A-Za-z0-9._-]{1,40}$/, 'SKU: letras, números, ponto, hífen ou sublinhado');
export const productInput = z.object({
  sku, name: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(4000)),
  priceCents: brl, costCents: brl,
  weightGrams: opt(z.coerce.number().int().min(0).max(100000)),
  active: z.preprocess((v) => v === true || v === 'on' || v === 'true', z.boolean()),
});
export const kitInput = z.object({
  sku, name: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(4000)), priceCents: brl,
  active: z.preprocess((v) => v === true || v === 'on' || v === 'true', z.boolean()),
  items: z.array(z.object({ productId: uuid, quantity: z.coerce.number().int().min(1).max(1000) })).min(1, 'o kit precisa de ao menos um produto').max(50),
});

export const orderInput = z.object({
  customerId: uuid,
  items: z.array(z.object({ productId: opt(uuid), kitId: opt(uuid), quantity: z.coerce.number().int().min(1).max(1000) })
    .refine((i) => Boolean(i.productId) !== Boolean(i.kitId), 'escolha um produto ou um kit')).min(1, 'adicione ao menos um item').max(100),
  discountCents: brl, shippingCents: brl,
  notes: opt(z.string().trim().max(4000)),
  addressId: opt(uuid), dealId: opt(uuid), sellerId: opt(uuid), conversationId: opt(uuid),
});
export const orderTransitionInput = z.object({
  orderId: uuid, axis: z.enum(['commercial', 'logistics', 'financial']), to: z.string().min(2).max(40), note: opt(z.string().trim().max(1000)),
});
export const orderReceiveInput = z.object({
  orderId: uuid, amountCents: brl.refine((v) => v > 0, 'informe um valor'), note: opt(z.string().trim().max(1000)),
  method: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')),
  paidAt: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida')),
});
export const orderFilter = z.object({
  q: opt(z.string().trim().max(60)),
  commercial: opt(z.enum(['draft', 'confirmed', 'canceled'])),
  logistics: opt(z.string().max(40)), financial: opt(z.string().max(40)),
  mine: z.preprocess((v) => v === '1' || v === true, z.boolean()).default(false),
  customerId: opt(uuid),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});

export const pipelineInput = z.object({ name: z.string().trim().min(2).max(80) });
export const stageInput = z.object({ pipelineId: uuid, name: z.string().trim().min(1).max(60), kind: z.enum(['open', 'won', 'lost']).default('open') });
export const dealInput = z.object({
  pipelineId: uuid, stageId: uuid, title: z.string().trim().min(2).max(160), valueCents: brl,
  customerId: opt(uuid), ownerId: opt(uuid),
});
export const moveDealInput = z.object({ dealId: uuid, stageId: uuid });

const datetimeLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'data inválida');
export const taskInput = z.object({
  title: z.string().trim().min(2).max(200), description: opt(z.string().trim().max(4000)),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  dueAt: opt(datetimeLocal), assigneeId: opt(uuid),
  customerId: opt(uuid), orderId: opt(uuid), dealId: opt(uuid),
});
export const taskStatusInput = z.object({ taskId: uuid, status: z.enum(['open', 'done', 'canceled']) });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida');
export const periodInput = z.object({ from: day, to: day }).refine((p) => p.to >= p.from, 'o fim deve ser depois do início');
export const goalInput = z.object({
  name: z.string().trim().min(2).max(120),
  metric: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]),
  userId: opt(uuid), periodStart: day, periodEnd: day,
  target: z.string().trim().min(1),
  recurrence: z.enum(['none', 'daily']).default('none'),
}).refine((g) => g.periodEnd >= g.periodStart, { message: 'o fim deve ser depois do início', path: ['periodEnd'] })
  .transform((g, ctx) => {
    let target: number;
    try { target = GOAL_METRICS[g.metric].money ? parseBRL(g.target) : Number(g.target.replace(/\D/g, '')); } catch { target = NaN; }
    if (!Number.isSafeInteger(target) || target <= 0) { ctx.addIssue({ code: 'custom', message: 'alvo inválido', path: ['target'] }); return z.NEVER; }
    return { ...g, target };
  });
export const awardInput = z.object({
  userId: uuid, goalId: opt(uuid), title: z.string().trim().min(2).max(160), description: opt(z.string().trim().max(2000)),
  valueCents: opt(brl),
});
/** Metas do vendedor: diária, semanal e mensal no mesmo indicador. Campo vazio = sem meta naquele período. */
export const sellerTargetsInput = z.object({
  userId: uuid,
  metric: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]).default('orders_confirmed_cents'),
  day: z.string().trim().max(30).optional(), week: z.string().trim().max(30).optional(), month: z.string().trim().max(30).optional(),
}).transform((g, ctx) => {
  const parse = (v: string | undefined, path: string): number | null => {
    if (!v) return null;
    let t: number;
    try { t = GOAL_METRICS[g.metric].money ? parseBRL(v) : Number(v.replace(/\D/g, '')); } catch { t = NaN; }
    if (!Number.isSafeInteger(t) || t < 0) { ctx.addIssue({ code: 'custom', message: 'valor inválido', path: [path] }); return null; }
    return t === 0 ? null : t;
  };
  return { userId: g.userId, metric: g.metric, day: parse(g.day, 'day'), week: parse(g.week, 'week'), month: parse(g.month, 'month') };
});
/** Faixa de faturamento (placa): ao atingir o valor, o vendedor conquista a faixa e o prêmio. */
export const revenueTierInput = z.object({
  name: z.string().trim().min(2).max(80),
  threshold: brl.refine((v) => v > 0, 'informe um valor maior que zero'),
  reward: opt(z.string().trim().max(300)),
  scope: z.enum(['month', 'all']).default('all'),
  metric: z.enum(['orders_confirmed_cents', 'orders_received_cents']).default('orders_received_cents'),
});
export const commissionPlanInput = z.object({ name: z.string().trim().min(2).max(120), userId: opt(uuid) });
export const commissionVersionInput = z.object({
  planId: uuid, effectiveFrom: day,
  ratePercent: z.string().trim().regex(/^\d{1,3}([.,]\d{1,2})?$/, 'percentual inválido').transform((v) => Math.round(Number(v.replace(',', '.')) * 100))
    .refine((bp) => bp >= 0 && bp <= 10000, 'entre 0% e 100%'),
});
export const reportInput = z.object({ from: day, to: day, group: z.enum(['day', 'seller', 'product']).default('day') })
  .refine((p) => p.to >= p.from, 'o fim deve ser depois do início');

export { z };

// ---------------------------------------------------------------------
// Fase 5 · Logística
// ---------------------------------------------------------------------
export const INCIDENT_KINDS = ['address_issue', 'recipient_absent', 'refused', 'damaged', 'lost', 'delayed', 'other'] as const;
export const RETURN_REASONS = ['refused', 'not_found', 'customer_request', 'damaged', 'wrong_item', 'other'] as const;
export const RETURN_OUTCOMES = ['restocked', 'discarded', 'resent', 'refunded'] as const;

export const shipmentFilter = z.object({
  q: opt(z.string().trim().max(60)),
  status: opt(z.enum(['awaiting_shipment', 'posted', 'in_transit', 'out_for_delivery', 'delivered', 'awaiting_pickup', 'returning', 'returned', 'incident', 'active', 'stalled'])),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});
export const trackingInput = z.object({
  orderId: uuid,
  carrier: opt(z.string().trim().min(2).max(60)),
  code: opt(z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/, 'código com 4 a 40 letras, números ou hífen')),
});
export const trackingEventInput = z.object({
  orderId: uuid, description: z.string().trim().min(2).max(300), location: opt(z.string().trim().max(120)), occurredAt: opt(datetimeLocal),
});
export const incidentInput = z.object({
  orderId: uuid, kind: z.enum(INCIDENT_KINDS), description: z.string().trim().min(2).max(2000),
  assigneeId: opt(uuid), dueAt: opt(datetimeLocal),
  markOrder: z.preprocess((v) => v === undefined || v === true || v === 'on' || v === 'true', z.boolean()),
});
export const incidentUpdateInput = z.object({
  incidentId: uuid, status: z.enum(['open', 'in_progress', 'resolved', 'canceled']),
  resolution: opt(z.string().trim().max(2000)), assigneeId: opt(uuid),
});
export const incidentFilter = z.object({ status: z.enum(['active', 'resolved', 'canceled', 'all']).default('active') });
export const returnInput = z.object({ orderId: uuid, reason: z.enum(RETURN_REASONS), notes: opt(z.string().trim().max(2000)) });
export const returnAdvanceInput = z.object({
  returnId: uuid, to: z.enum(['in_transit', 'received', 'closed', 'canceled']),
  outcome: opt(z.enum(RETURN_OUTCOMES)), note: opt(z.string().trim().max(1000)),
});
export const returnFilter = z.object({ status: z.enum(['active', 'closed', 'all']).default('active') });

// ---------------------------------------------------------------------
// Fase 7 · Financeiro
// ---------------------------------------------------------------------
const page = { limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) };
export const receivableFilter = z.object({
  q: opt(z.string().trim().max(60)),
  bucket: z.enum(['all', 'delivered', 'in_route', 'overdue', 'partial']).default('all'),
  ...page,
});
export const paymentFilter = z.object({
  from: opt(day), to: opt(day), method: opt(z.enum(PAYMENT_METHODS)),
  reconciled: z.enum(['all', 'yes', 'no']).default('all'),
  ...page,
});
export const reconcileInput = z.object({
  paymentId: uuid, reconciled: z.preprocess((v) => v === '1' || v === 'true' || v === true, z.boolean()), note: opt(z.string().trim().max(500)),
});
export const payableInput = z.object({
  description: z.string().trim().min(2).max(200), category: z.enum(PAYABLE_CATEGORIES), supplier: opt(z.string().trim().max(120)),
  amountCents: brl.refine((v) => v > 0, 'informe um valor'), dueDate: day, competenceDate: opt(day), notes: opt(z.string().trim().max(2000)),
});
export const payablePayInput = z.object({
  payableId: uuid, paidCents: opt(brl.refine((v) => v > 0, 'valor inválido')),
  method: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), paidAt: opt(day),
});
export const payableFilter = z.object({
  status: z.enum(['open', 'overdue', 'paid', 'canceled', 'all']).default('open'),
  category: opt(z.enum(PAYABLE_CATEGORIES)), ...page,
});

// ---------------------------------------------------------------------
// Fase 3 · Atendimentos
// ---------------------------------------------------------------------
export const conversationFilter = z.object({
  box: z.preprocess(empty, z.enum(['mine', 'queue', 'open', 'pending', 'closed', 'all']).default('mine')),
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

// ---------------------------------------------------------------------
// Fase 6 · Marketing (parte interna)
// ---------------------------------------------------------------------
export const CAMPAIGN_PLATFORMS = ['meta', 'google', 'tiktok', 'instagram', 'referral', 'other'] as const;
const adIds = z.preprocess(
  (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/)).map((s) => String(s).trim()).filter(Boolean),
  z.array(z.string().regex(/^[A-Za-z0-9_.:-]{3,80}$/, 'ID de anúncio inválido')).max(200),
);
const utm = (max: number) => opt(z.string().trim().max(max).regex(/^[A-Za-z0-9_.-]*$/, 'use letras, números, ponto, hífen ou _'));
export const campaignInput = z.object({
  name: z.string().trim().min(2, 'nome muito curto').max(120),
  platform: z.enum(CAMPAIGN_PLATFORMS),
  adIds: adIds.default([]),
  utmSource: utm(80), utmMedium: utm(80), utmCampaign: utm(120),
  notes: opt(z.string().trim().max(2000)),
});
export const campaignUpdateInput = campaignInput.extend({ campaignId: uuid, status: z.enum(['active', 'paused', 'archived']) });
export const adSpendInput = z.object({
  campaignId: uuid, day,
  spendCents: brl.refine((v) => v >= 0, 'valor inválido'),
  impressions: opt(z.coerce.number().int().min(0).max(2_000_000_000)),
  clicks: opt(z.coerce.number().int().min(0).max(2_000_000_000)),
  note: opt(z.string().trim().max(300)),
});
export const marketingFilter = z.object({
  from: opt(day), to: opt(day),
  group: z.preprocess(empty, z.enum(['campaign', 'platform', 'day']).default('campaign')),
});
export const conversationCampaignInput = z.object({ conversationId: uuid, campaignId: opt(uuid) });
export const orderCampaignInput = z.object({ orderId: uuid, campaignId: opt(uuid) });
// Rastreio por criativo: "Conjunto / Criativo", uma linha por criativo
export const adCodesInput = z.object({
  campaignName: z.string().trim().min(2, 'informe o nome da campanha').max(120),
  lines: z.string().max(20000).transform((v, ctx) => {
    const items = v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [adset, ...rest] = l.split(/\s*[/|>›]\s*/);
      return { adset: (rest.length ? adset! : 'Conjunto 1').slice(0, 120), ad: (rest.length ? rest.join(' / ') : adset!).slice(0, 120) };
    });
    if (items.length === 0) { ctx.addIssue({ code: 'custom', message: 'escreva ao menos um criativo' }); return z.NEVER; }
    if (items.length > 100) { ctx.addIssue({ code: 'custom', message: 'no máximo 100 criativos por vez' }); return z.NEVER; }
    return items;
  }),
});
export const adCodeDeleteInput = z.object({ adCodeId: uuid });
export const orderAdCodeInput = z.object({ orderId: uuid, origin: z.string().max(4000).default('') });
export const linkAdInput = z.object({ campaignId: uuid, adId: z.string().trim().regex(/^[A-Za-z0-9_.:-]{3,80}$/, 'ID de anúncio inválido') });

// Fase 6 · Conexão com Meta Ads / Google Ads
export const adAccountToggleInput = z.object({ accountId: uuid, enabled: z.enum(['true', 'false']).transform((v) => v === 'true') });
export const adPlatformLinkInput = z.object({
  platformCampaignId: uuid,
  campaignId: z.union([uuid, z.literal('')]).optional().transform((v) => (v ? v : null)),
});
export const adChooseInput = z.object({
  loginId: uuid,
  accountIds: z.preprocess((v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(uuid).max(500)),
});
export const adLoginInput = z.object({ loginId: uuid });
export const adSyncInput = z.object({ accountId: uuid });

// WhatsApp: envio pelo Nutra e escolha do número
export const waSendInput = z.object({ conversationId: uuid, body: z.string().trim().min(1, 'escreva a mensagem').max(4096) });
export const waConnectInput = z.object({ phoneNumberId: z.string().regex(/^[0-9]{5,30}$/), wabaId: z.string().regex(/^[0-9]{5,30}$/), display: z.string().trim().max(40).default('') });
export const waAccountInput = z.object({ wabaId: z.preprocess(digits, z.string().regex(/^[0-9]{5,30}$/, 'o ID da conta do WhatsApp tem só números')) });

// Automações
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
// Notificações no celular e WhatsApp da equipe
export const memberWhatsappInput = z.object({
  userId: opt(uuid),
  whatsapp: z.preprocess((v) => (typeof v === 'string' ? (v.replace(/\D/g, '') || undefined) : v),
    z.string().regex(/^(\d{10,11}|\d{12,15})$/, 'WhatsApp com DDD + número').optional()),
});
export const pushSubscriptionInput = z.object({
  endpoint: z.string().url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
  device: opt(z.string().trim().max(120)),
});
// Webhook de notificação (Pushcut ou outro aplicativo)
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.localhost|.*\.internal|.*\.test|metadata\.google\.internal)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

/** Só https, porta padrão, sem usuário/senha e sem IP ou nome de rede interna (o servidor não chama a própria rede). */
export function checkWebhookUrl(raw: string): { ok: true; url: string; kind: 'pushcut' | 'generic' } | { ok: false; error: string } {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok: false, error: 'Endereço inválido: cole o link completo, começando com https://' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'O endereço precisa começar com https://' };
  if (u.username || u.password) return { ok: false, error: 'O endereço não pode ter usuário e senha.' };
  if (u.port && u.port !== '443') return { ok: false, error: 'Use um endereço na porta padrão (443).' };
  if (IP_LITERAL.test(u.hostname) || PRIVATE_HOST.test(u.hostname) || !u.hostname.includes('.')) return { ok: false, error: 'Use o endereço público do aplicativo (não um IP ou rede interna).' };
  if (u.toString().length > 1000) return { ok: false, error: 'Endereço longo demais.' };
  const kind: 'pushcut' | 'generic' = u.hostname === 'api.pushcut.io' ? 'pushcut' : 'generic';
  if (kind === 'pushcut' && !/^\/[^/]+\/notifications\/[^/]+\/?$/.test(u.pathname)) {
    return { ok: false, error: 'No Pushcut, copie o "Webhook URL" da notificação: https://api.pushcut.io/…/notifications/Nome' };
  }
  return { ok: true, url: u.toString(), kind };
}

export const webhookInput = z.object({
  url: z.string().trim().min(8, 'cole o endereço').max(1000),
  label: opt(z.string().trim().max(60)),
});

export const automationToggleInput = z.object({ automationId: uuid, enabled: z.enum(['true', 'false']).transform((v) => v === 'true') });
export const automationIdInput = z.object({ automationId: uuid });

// Notas fiscais
export const invoiceInput = z.object({
  orderId: uuid,
  number: z.coerce.number().int().min(1, 'número inválido').max(999_999_999),
  series: z.preprocess(empty, z.coerce.number().int().min(0).max(999).default(1)),
  accessKey: opt(z.preprocess(digits, z.string().length(44, 'a chave de acesso tem 44 números'))),
  issuedOn: day,
  amountCents: opt(brl.refine((v) => v > 0, 'valor inválido')),
  pdfUrl: opt(z.string().trim().url('link inválido').max(500).refine((v) => v.startsWith('https://'), 'use um link https://')),
});
export const invoiceCancelInput = z.object({ invoiceId: uuid, reason: z.string().trim().min(15, 'explique o motivo (mínimo de 15 caracteres)').max(255) });

// "Ativar Facebook / Google": app da agência guardado por organização (chave no Vault)
export const adAppInput = z.object({
  provider: z.enum(['meta', 'google']),
  appId: z.string().trim().min(5, 'cole o ID do app').max(200),
  secret: z.string().trim().min(8, 'cole a chave secreta').max(200),
  developerToken: z.string().trim().max(100).nullish().transform((v) => v || null),
}).superRefine((v, c) => {
  if (v.provider === 'meta' && !/^[0-9]{5,30}$/.test(v.appId)) c.addIssue({ code: 'custom', path: ['appId'], message: 'o ID do app da Meta tem só números' });
  if (v.provider === 'google' && !/\.apps\.googleusercontent\.com$/.test(v.appId)) c.addIssue({ code: 'custom', path: ['appId'], message: 'o ID do cliente do Google termina em .apps.googleusercontent.com' });
});
export const adAppProviderInput = z.object({ provider: z.enum(['meta', 'google']) });
export * from './funnel';

// ---------------------------------------------------------------------
// Estoque
// ---------------------------------------------------------------------
export const STOCK_ENTRY_KINDS = ['purchase', 'loss', 'adjustment'] as const;
const qtyInt = z.coerce.number().int();
export const stockCountInput = z.object({ productId: uuid, quantity: qtyInt.min(0).max(1000000), note: opt(z.string().trim().max(500)) });
export const stockEntryInput = z.object({
  productId: uuid, kind: z.enum(STOCK_ENTRY_KINDS), quantity: qtyInt.min(-1000000).max(1000000).refine((v) => v !== 0, 'informe uma quantidade'),
  unitCostCents: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), brl.optional()),
  note: opt(z.string().trim().max(500)),
}).refine((e) => e.kind === 'adjustment' || e.quantity > 0, { message: 'a quantidade deve ser positiva', path: ['quantity'] });
export const stockSettingsInput = z.object({
  productId: uuid, minQuantity: opt(qtyInt.min(0).max(1000000)), leadDays: qtyInt.min(0).max(180),
});
export const stockReportInput = z.object({ from: day, to: day }).refine((p) => p.to >= p.from, 'o fim deve ser depois do início');

// ---------------------------------------------------------------------
// Cláudia (assistente): entradas das ações que a IA pede (validadas antes de propor e de executar)
// ---------------------------------------------------------------------
export const CLAUDIA_AXES = { comercial: 'commercial', logistica: 'logistics', financeiro: 'financial' } as const;
export const claudiaSearchOrders = z.object({
  cliente: opt(z.string().trim().max(60)), numero: z.coerce.number().int().min(1).max(99999999).optional(),
});
export const claudiaOrderRef = z.object({ pedido_id: uuid });
export const claudiaCustomerSearch = z.object({ busca: z.string().trim().min(2).max(100) });
export const claudiaStockSearch = z.object({ produto: opt(z.string().trim().max(80)) });
export const claudiaTransition = z.object({
  pedido_id: uuid, eixo: z.enum(['comercial', 'logistica', 'financeiro']), nova_situacao: z.string().trim().min(2).max(40),
  motivo: opt(z.string().trim().max(500)),
});
export const claudiaPayment = z.object({
  pedido_id: uuid, valor_centavos: z.coerce.number().int().min(1).max(100_000_000),
  forma: z.preprocess(empty, z.enum(PAYMENT_METHODS).default('pix')), observacao: opt(z.string().trim().max(500)),
});
export const claudiaReturn = z.object({
  pedido_id: uuid, motivo: z.enum(RETURN_REASONS), destino: z.enum(RETURN_OUTCOMES).optional(),
  mercadoria_ja_voltou: z.boolean().default(false), observacao: opt(z.string().trim().max(500)),
}).refine((r) => !r.mercadoria_ja_voltou || r.destino, { message: 'informe o destino da mercadoria', path: ['destino'] });
export const claudiaStockEntry = z.object({
  produto_id: uuid, tipo: z.enum(STOCK_ENTRY_KINDS), quantidade: z.coerce.number().int().min(-1000000).max(1000000),
  observacao: opt(z.string().trim().max(500)),
});
export const claudiaGoals = z.object({ periodo: z.enum(['hoje', 'atuais', 'todas']).default('hoje') });
export const claudiaCreateGoal = z.object({
  nome: z.string().trim().min(2).max(120),
  indicador: z.enum(Object.keys(GOAL_METRICS) as [GoalMetric, ...GoalMetric[]]),
  alvo: z.number().positive().max(1_000_000_000),
  inicio: day, fim: day,
  vendedor_id: opt(uuid),
}).refine((g) => g.fim >= g.inicio, { message: 'o fim deve ser depois do início', path: ['fim'] })
  .refine((g) => GOAL_METRICS[g.indicador].money || Number.isInteger(g.alvo), { message: 'quantidade de pedidos deve ser um número inteiro', path: ['alvo'] });
export const claudiaArea = z.object({
  area: z.string().trim().min(2).max(40),
  de: opt(day), ate: opt(day),
  agrupar: z.enum(['day', 'seller', 'product']).default('day'),
});
export const claudiaMessage = z.string().trim().min(1, 'escreva uma mensagem').max(4000);

// Notas fiscais pela Focus NFe: dados fiscais da empresa (definidos com o contador)
export const fiscalSettingsInput = z.object({
  cnpj: z.preprocess(digits, z.string().length(14, 'o CNPJ tem 14 números')),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF inválida'),
  operation_nature: z.string().trim().min(2, 'informe a natureza da operação').max(60),
  ncm: z.preprocess(digits, z.string().length(8, 'o NCM tem 8 números')),
  cfop_internal: z.preprocess(digits, z.string().regex(/^5\d{3}$/, 'CFOP dentro do estado começa com 5 (ex.: 5102)')),
  cfop_interstate: z.preprocess(digits, z.string().regex(/^6\d{3}$/, 'CFOP para outro estado começa com 6 (ex.: 6102)')),
  icms_csosn: z.enum(['102', '103', '300', '400'], { message: 'CSOSN inválido' }),
  icms_origin: z.coerce.number().int().min(0).max(8),
  pis_cst: z.preprocess(digits, z.string().regex(/^\d{2}$/, 'CST do PIS tem 2 números')),
  cofins_cst: z.preprocess(digits, z.string().regex(/^\d{2}$/, 'CST da COFINS tem 2 números')),
  unit: z.string().trim().toUpperCase().regex(/^[A-Z]{1,6}$/, 'unidade inválida (ex.: UN)'),
  buyer_presence: z.coerce.number().int().refine((v) => [1, 2, 3, 4, 9].includes(v), 'presença inválida'),
  payment_code: z.enum(['01', '03', '04', '15', '17', '20', '99']),
  send_email: z.preprocess((v) => v === 'on' || v === true || v === 'true', z.boolean()),
});
export type FiscalSettingsInput = z.infer<typeof fiscalSettingsInput>;
export const nfeCancelInput = z.object({ emissionId: uuid, reason: z.string().trim().min(15, 'explique o motivo (mínimo de 15 caracteres)').max(255) });
