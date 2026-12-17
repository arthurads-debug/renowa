'use server';
import { findCustomerByPhone, quickOrder, setCampaignSeller } from '@nutra/domain';
import { act, fields, jsonField, type ActionState } from '@/lib/actions';
import { asCurrentUser, requirePermission } from '@/lib/session';

/** Lança o pedido completo (cliente + endereço + itens) e, por padrão, já confirma. */
export async function quickOrderAction(_: ActionState, f: FormData) {
  return act((tx, c) => quickOrder(tx, c.org.organizationId, { ...fields(f), items: jsonField(f, 'items') }),
    'Pedido lançado.', ['/vendedor', '/pedidos', '/logistica', '/financeiro/receber']);
}

/** Cliente já cadastrado com este telefone (preenche o formulário). */
export async function lookupCustomerAction(phone: string) {
  const ctx = await requirePermission('orders.create');
  return asCurrentUser((tx) => findCustomerByPhone(tx, ctx.org.organizationId, phone)).catch(() => null);
}

export interface CepInfo { street: string; district: string; city: string; state: string }
/**
 * Endereço pelo CEP via ViaCEP (GET https://viacep.com.br/ws/{cep}/json/; CEP inexistente traz "erro": "true").
 * Chamado pelo servidor: o navegador não fala com terceiros e a vendedora só confere e completa o número.
 */
export async function lookupCepAction(raw: string): Promise<CepInfo | null> {
  await requirePermission('orders.create');
  const cep = String(raw ?? '').replace(/\D/g, '');
  if (cep.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(5000), cache: 'force-cache' });
    if (!r.ok) return null;
    const j = (await r.json()) as { erro?: unknown; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
    if (j.erro) return null;
    return { street: j.logradouro ?? '', district: j.bairro ?? '', city: j.localidade ?? '', state: j.uf ?? '' };
  } catch { return null; }
}

/** Gestor marca de qual vendedora é uma campanha (o gasto vai para o painel dela). */
export async function setCampaignSellerAction(_: ActionState, f: FormData) {
  return act((tx, c) => setCampaignSeller(tx, c.org.organizationId, { campaignId: String(f.get('campaignId') ?? ''), userId: String(f.get('userId') ?? '') || null }),
    'Campanha atualizada.', ['/trafego/campanhas', '/vendedor']);
}
