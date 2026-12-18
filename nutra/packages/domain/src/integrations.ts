import type { Tx } from '@nutra/database';
import { requirePermission } from './access';

export const PROVIDERS = {
  whatsapp_cloud: { label: 'WhatsApp Cloud API (Meta)', phase: 3 },
  meta_ads: { label: 'Meta Ads (OAuth)', phase: 6 },
  google_ads: { label: 'Google Ads (OAuth)', phase: 6 },
  paylog: { label: 'Paylog', phase: 5 },
  ai: { label: 'Provedor de IA', phase: 10 },
  '123log': { label: '123log (envios)', phase: 5 },
  invoice_provider: { label: 'Emissor de notas fiscais', phase: 7 },
} as const;

export type IntegrationStatus = 'awaiting_credentials' | 'connected' | 'error' | 'disabled';
export const STATUS_LABEL: Record<IntegrationStatus, string> = {
  awaiting_credentials: 'Aguardando credenciais', connected: 'Conectado (testado)', error: 'Erro no último teste', disabled: 'Desativado',
};

export async function listIntegrations(tx: Tx, orgId: string) {
  await requirePermission(tx, orgId, 'integrations.read');
  const { rows } = await tx.query('select provider, status, last_tested_at, last_error, config from public.integration_connections where organization_id = $1 order by provider', [orgId]);
  return rows as { provider: keyof typeof PROVIDERS; status: IntegrationStatus; last_tested_at: Date | null; last_error: string | null; config: Record<string, unknown> }[];
}
