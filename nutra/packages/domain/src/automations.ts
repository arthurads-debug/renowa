import type { Tx } from '@nutra/database';
import { automationIdInput, automationInput, automationToggleInput } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';
import { FINANCIAL_STATUS, LOGISTICS_STATUS } from '@nutra/shared';

export type AutomationTrigger = 'conversation.new' | 'order.confirmed' | 'order.logistics' | 'order.financial';
export type AutomationAction = 'whatsapp' | 'whatsapp_seller' | 'task' | 'notify';
export interface Automation {
  id: string; name: string; trigger: AutomationTrigger; triggerStatus: string | null; action: AutomationAction; message: string | null;
  templateName: string | null; templateLang: string | null; templateParams: string[]; taskDueHours: number | null; enabled: boolean;
  runs: number; lastRunAt: Date | null; failures: number;
}
export interface AutomationRun { id: number; automationName: string; status: 'done' | 'skipped' | 'failed'; detail: string | null; orderId: string | null; orderNumber: number | null; conversationId: string | null; at: Date }

const mapA = (r: Record<string, unknown>): Automation => ({
  id: r.id as string, name: r.name as string, trigger: r.trigger as AutomationTrigger, triggerStatus: r.trigger_status as string | null, action: r.action as AutomationAction,
  message: r.message as string | null, templateName: r.template_name as string | null, templateLang: r.template_lang as string | null,
  templateParams: (r.template_params as string[] | null) ?? [], taskDueHours: r.task_due_hours === null ? null : Number(r.task_due_hours), enabled: r.enabled === true,
  runs: Number(r.runs ?? 0), lastRunAt: (r.last_run_at as Date | null) ?? null, failures: Number(r.failures ?? 0),
});

export async function listAutomations(tx: Tx, org: string): Promise<Automation[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`
    select a.*, (select count(*) from public.automation_runs r where r.automation_id = a.id) as runs,
           (select max(created_at) from public.automation_runs r where r.automation_id = a.id) as last_run_at,
           (select count(*) from public.automation_runs r where r.automation_id = a.id and r.status = 'failed' and r.created_at > now() - interval '7 days') as failures
      from public.automations a where a.organization_id = $1 order by a.created_at`, [org]);
  return rows.map(mapA);
}

export async function listAutomationRuns(tx: Tx, org: string, limit = 50): Promise<AutomationRun[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`
    select r.id, a.name, r.status, r.detail, r.order_id, o.number, r.conversation_id, r.created_at
      from public.automation_runs r join public.automations a on a.id = r.automation_id left join public.orders o on o.id = r.order_id
     where r.organization_id = $1 order by r.created_at desc, r.id desc limit $2`, [org, limit]);
  return rows.map((r) => ({ id: Number(r.id), automationName: r.name, status: r.status, detail: r.detail, orderId: r.order_id, orderNumber: r.number === null ? null : Number(r.number), conversationId: r.conversation_id, at: r.created_at }));
}

export async function saveAutomation(tx: Tx, org: string, raw: unknown): Promise<string> {
  const a = automationInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  const [tpl, lang] = a.template ? a.template.split('|') : [null, null];
  const needsStatus = a.trigger === 'order.logistics' || a.trigger === 'order.financial';
  const wa = a.action === 'whatsapp' || a.action === 'whatsapp_seller';
  if (needsStatus && !(a.triggerStatus! in (a.trigger === 'order.logistics' ? LOGISTICS_STATUS : FINANCIAL_STATUS))) {
    throw new DomainError('invalid', a.trigger === 'order.logistics' ? 'Escolha uma situação de entrega.' : 'Escolha uma situação do financeiro.');
  }
  const { rows } = await guard(tx.query<{ id: string }>('select public.automation_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as id',
    [org, a.automationId ?? null, a.name, a.trigger, needsStatus ? a.triggerStatus : null, a.action, a.message ?? null,
     wa ? tpl : null, wa ? lang : null, wa && tpl ? a.params : [], a.action === 'task' ? a.dueHours ?? null : null]));
  return rows[0]!.id;
}

export async function setAutomationEnabled(tx: Tx, org: string, raw: unknown): Promise<void> {
  const a = automationToggleInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  await guard(tx.query('select public.automation_set_enabled($1,$2,$3)', [org, a.automationId, a.enabled]));
}

export async function deleteAutomation(tx: Tx, org: string, raw: unknown): Promise<void> {
  const a = automationIdInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  await guard(tx.query('select public.automation_delete($1,$2)', [org, a.automationId]));
}

// ---------------------------------------------------------------------
// Execução (somente transação de serviço: consumidor de eventos)
// ---------------------------------------------------------------------
export interface AutomationCtx {
  order_id?: string; number?: number; total_cents?: number; tracking_code?: string | null; carrier?: string | null;
  seller_id?: string | null; seller_name?: string | null; customer_id?: string | null; customer_name?: string | null; conversation_id?: string | null; wa_id?: string | null;
  received_cents?: number; seller_whatsapp?: string | null; customer_phone?: string | null; items?: string | null; phone_number_id?: string | null;
  shipping_address?: { street?: string; number?: string; complement?: string | null; district?: string; city?: string; state?: string; zip?: string } | null;
}

export async function automationTargets(tx: Tx, org: string, trigger: AutomationTrigger, status: string | null, at: string): Promise<Automation[]> {
  const { rows } = await tx.query('select * from public.automation_targets($1,$2,$3,$4)', [org, trigger, status, at]);
  return rows.map(mapA);
}

export async function automationContext(tx: Tx, org: string, orderId: string | null, conversationId: string | null): Promise<AutomationCtx | null> {
  const { rows } = await tx.query('select public.automation_context($1,$2,$3) as c', [org, orderId, conversationId]);
  return (rows[0]?.c as AutomationCtx | null) ?? null;
}

export async function automationConversation(tx: Tx, org: string, waId: string, name: string | null, customerId: string | null): Promise<string> {
  const { rows } = await guard(tx.query<{ id: string }>('select public.automation_conversation($1,$2,$3,$4) as id', [org, waId, name, customerId]));
  return rows[0]!.id;
}

/** Registra a execução (e cria a tarefa/notificação). false = já tinha rodado para esse evento. */
export async function automationRun(tx: Tx, org: string, p: { automationId: string; eventId: string; orderId: string | null; conversationId: string | null; status: 'done' | 'skipped' | 'failed'; detail: string | null; text: string }): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>('select public.automation_run($1,$2,$3,$4,$5,$6,$7,$8) as ok',
    [org, p.automationId, p.eventId, p.orderId, p.conversationId, p.status, p.detail, p.text]);
  return rows[0]?.ok === true;
}

export async function automationAlreadyRan(tx: Tx, automationId: string, eventId: string): Promise<boolean> {
  const { rows } = await tx.query('select 1 from public.automation_runs where automation_id = $1 and event_id = $2', [automationId, eventId]);
  return rows.length > 0;
}

/** Cliente escreveu nas últimas 24 h (só nesse período o WhatsApp aceita texto livre). */
export async function conversationWindowOpen(tx: Tx, org: string, conversationId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(`select coalesce(last_inbound_at > now() - interval '24 hours', false) as ok from public.conversations where organization_id = $1 and id = $2`, [org, conversationId]);
  return rows[0]?.ok === true;
}
