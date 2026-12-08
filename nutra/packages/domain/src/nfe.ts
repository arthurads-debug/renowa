import type { Tx } from '@nutra/database';
import { fiscalSettingsInput, nfeCancelInput, uuid, type FiscalSettingsInput } from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

/**
 * Notas fiscais pela Focus NFe (docs oficiais lidas em 08/12/2026, ver INTEGRATIONS.md).
 * O token fica no Supabase Vault; a tela só sabe se existe. A rotina (serviço) envia, consulta e cancela.
 */

export type FocusEnv = 'homologacao' | 'producao';
export interface FocusStatus {
  hasToken: boolean; environment: FocusEnv; lastOkAt: Date | null; lastError: string | null;
  hasSettings: boolean; authorized: number; pending: number; errors: number;
}

const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);

export async function focusStatus(tx: Tx, orgId: string): Promise<FocusStatus> {
  const { rows } = await guard(tx.query<{ s: Record<string, unknown> }>('select public.focus_status($1) as s', [orgId]));
  const s = rows[0]?.s ?? {};
  return {
    hasToken: s.has_token === true, environment: s.environment === 'producao' ? 'producao' : 'homologacao',
    lastOkAt: date(s.last_ok_at), lastError: typeof s.last_error === 'string' ? s.last_error : null,
    hasSettings: s.has_settings === true, authorized: Number(s.authorized ?? 0), pending: Number(s.pending ?? 0), errors: Number(s.errors ?? 0),
  };
}

export async function focusSave(tx: Tx, orgId: string, env: FocusEnv, token: string): Promise<void> {
  await requirePermission(tx, orgId, 'integrations.manage');
  const v = token.trim();
  if (v.length < 16 || v.length > 200 || !/^[A-Za-z0-9_-]+$/.test(v)) throw new DomainError('invalid', 'Token inválido: copie de novo do painel da Focus.');
  await guard(tx.query('select public.focus_save($1,$2,$3)', [orgId, env === 'producao' ? 'producao' : 'homologacao', v]));
}

export async function focusDisconnect(tx: Tx, orgId: string): Promise<void> {
  await requirePermission(tx, orgId, 'integrations.manage');
  await guard(tx.query('select public.focus_disconnect($1)', [orgId]));
}

export type FiscalSettings = FiscalSettingsInput;

export async function getFiscalSettings(tx: Tx, orgId: string): Promise<FiscalSettings | null> {
  await requirePermission(tx, orgId, 'invoices.manage');
  const { rows } = await tx.query('select * from public.fiscal_settings where organization_id = $1', [orgId]);
  const r = rows[0];
  return r ? {
    cnpj: r.cnpj, state: r.state, operation_nature: r.operation_nature, ncm: r.ncm, cfop_internal: r.cfop_internal, cfop_interstate: r.cfop_interstate,
    icms_csosn: r.icms_csosn, icms_origin: Number(r.icms_origin), pis_cst: r.pis_cst, cofins_cst: r.cofins_cst, unit: r.unit,
    buyer_presence: Number(r.buyer_presence), payment_code: r.payment_code, send_email: r.send_email === true,
  } : null;
}

export async function saveFiscalSettings(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const s = fiscalSettingsInput.parse(raw);
  await requirePermission(tx, orgId, 'invoices.manage');
  await guard(tx.query('select public.fiscal_settings_save($1,$2)', [orgId, JSON.stringify(s)]));
}

/** Pede a nota do pedido; a rotina envia à Focus em seguida. Devolve o id da emissão. */
export async function requestNfe(tx: Tx, orgId: string, orderId: string): Promise<string> {
  const id = uuid.parse(orderId);
  await requirePermission(tx, orgId, 'invoices.manage');
  const { rows } = await guard(tx.query<{ id: string }>('select public.nfe_request($1,$2) as id', [orgId, id]));
  return rows[0]!.id;
}

export async function cancelNfe(tx: Tx, orgId: string, raw: unknown): Promise<void> {
  const i = nfeCancelInput.parse(raw);
  await requirePermission(tx, orgId, 'invoices.manage');
  await guard(tx.query('select public.nfe_cancel_request($1,$2,$3)', [orgId, i.emissionId, i.reason]));
}

export interface NfeEmissionRow {
  id: string; orderId: string; orderNumber: number; customerName: string; environment: FocusEnv;
  status: 'queued' | 'processing' | 'authorized' | 'error' | 'canceled'; message: string | null;
  accessKey: string | null; number: number | null; series: number | null; hasDanfe: boolean; hasXml: boolean;
  canceling: boolean; createdAt: Date; authorizedAt: Date | null;
}

interface EmissionDbRow {
  id: string; order_id: string; order_number: string; customer_name: string; environment: FocusEnv; status: NfeEmissionRow['status'];
  message: string | null; access_key: string | null; number: string | null; series: number | null; danfe_path: string | null; xml_path: string | null;
  cancel_state: string | null; created_at: Date; authorized_at: Date | null;
}
const toEmission = (r: EmissionDbRow): NfeEmissionRow => ({
  id: r.id, orderId: r.order_id, orderNumber: Number(r.order_number), customerName: r.customer_name, environment: r.environment,
  status: r.status, message: r.message, accessKey: r.access_key, number: r.number === null ? null : Number(r.number),
  series: r.series === null ? null : Number(r.series), hasDanfe: !!r.danfe_path, hasXml: !!r.xml_path,
  canceling: r.cancel_state !== null, createdAt: r.created_at, authorizedAt: r.authorized_at ?? null,
});

export async function listNfeEmissions(tx: Tx, orgId: string, limit = 50): Promise<NfeEmissionRow[]> {
  const { rows } = await tx.query<EmissionDbRow>(`
    select e.*, o.number as order_number, c.name as customer_name
      from public.nfe_emissions e join public.orders o on o.id = e.order_id join public.customers c on c.id = o.customer_id
     where e.organization_id = $1 order by e.created_at desc limit $2`, [orgId, limit]);
  return rows.map(toEmission);
}

/** Emissão vista pelo usuário (RLS): para baixar o DANFE/XML. */
export async function nfeFile(tx: Tx, orgId: string, id: string): Promise<{ environment: FocusEnv; danfePath: string | null; xmlPath: string | null; ref: string } | null> {
  const { rows } = await tx.query('select environment, danfe_path, xml_path, ref from public.nfe_emissions where id = $1 and organization_id = $2', [uuid.parse(id), orgId]);
  const r = rows[0];
  return r ? { environment: r.environment, danfePath: r.danfe_path, xmlPath: r.xml_path, ref: r.ref } : null;
}

// ---------------------------------------------------------------------
// Somente serviço (rotina): o banco recusa outros papéis.
// ---------------------------------------------------------------------

export async function focusCredentials(tx: Tx, orgId: string): Promise<{ token: string; environment: FocusEnv } | null> {
  const { rows } = await tx.query<{ token: string | null; environment: FocusEnv }>('select * from public.focus_credentials($1)', [orgId]);
  const r = rows[0];
  return r?.token ? { token: r.token, environment: r.environment } : null;
}

export interface NfeWork { id: string; orgId: string; kind: 'send' | 'check' | 'cancel'; ref: string; environment: FocusEnv; data: Record<string, unknown> }

export async function nfeClaimWork(tx: Tx, limit = 20): Promise<NfeWork[]> {
  const { rows } = await tx.query('select * from public.nfe_claim_work($1)', [limit]);
  return rows.map((r) => ({ id: r.id, orgId: r.organization_id, kind: r.kind, ref: r.ref, environment: r.environment, data: r.data ?? {} }));
}

export type NfeResult =
  | { status: 'processing' | 'retry' | 'error' | 'cancel_error' | 'cancel_retry' | 'canceled'; message?: string | null }
  | { status: 'authorized'; message?: string | null; accessKey: string; number: number; series: number; danfePath: string | null; xmlPath: string | null };

export async function nfeApply(tx: Tx, id: string, r: NfeResult): Promise<string> {
  const p = r.status === 'authorized'
    ? { message: r.message ?? null, access_key: r.accessKey, number: r.number, series: r.series, danfe_path: r.danfePath, xml_path: r.xmlPath }
    : { message: r.message ?? null };
  const { rows } = await tx.query<{ r: string }>('select public.nfe_apply($1,$2,$3) as r', [id, r.status, JSON.stringify(p)]);
  return rows[0]?.r ?? '';
}

export async function focusMark(tx: Tx, orgId: string, error: string | null): Promise<void> {
  await tx.query('select public.focus_mark($1,$2)', [orgId, error]);
}
