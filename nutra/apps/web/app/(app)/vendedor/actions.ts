'use server';
import { findCustomerByPhone, log123Send, log123Shipment, quickOrder, setCampaignSeller } from '@nutra/domain';
import { act, fields, jsonField, type ActionState } from '@/lib/actions';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { syncLog123 } from '@/lib/log123-core';
import { serviceRun } from '@/lib/whatsapp';

/**
 * Lança o pedido completo (cliente + endereço + itens) e já confirma, a não ser pelo botão de rascunho. Marcado "enviar para a 123log", envia em
 * seguida; se a 123log recusar, o pedido continua lançado e a mensagem diz o que falta.
 */
export async function quickOrderAction(_: ActionState, f: FormData): Promise<ActionState> {
  const draft = f.get('confirm') === '0';
  const r = await act((tx, c) => quickOrder(tx, c.org.organizationId, { ...fields(f), items: jsonField(f, 'items') }),
    draft ? 'Ainda não conta na meta nem foi para envio. Quando a venda fechar, abra o pedido e clique em Confirmar pedido.' : 'Pedido lançado.', ['/vendedor', '/pedidos', '/logistica', '/financeiro/receber', ...(f.get('orderId') ? [`/pedidos/${String(f.get('orderId'))}`] : [])]);
  if (!r?.ok || !r.id || draft) return r;
  const id = r.id; let org = ''; let wants = f.get('send123') === '1';
  const queued = await act(async (tx, c) => {
    org = c.org.organizationId;
    if (await log123Shipment(tx, org, id)) wants = true; // envio automático ligado: já entrou na fila ao confirmar
    else if (wants) await log123Send(tx, org, id);
  }, 'ok');
  if (!queued?.ok) return { ...r, message: `Não foi para a 123log: ${queued?.message ?? 'tente pela tela do pedido.'}` };
  if (!wants) return { ...r, message: 'Já está aguardando envio.' };
  await syncLog123(serviceRun, fetch, { org, max: 3, budgetMs: 10_000 }).catch((e) => console.error('[123log]', (e as Error).name));
  const s = await asCurrentUser((tx) => log123Shipment(tx, org, id)).catch(() => null);
  return { ...r, message: s?.status === 'sent' ? `Enviado para a 123log com o número ${s.number}.`
    : s?.status === 'error' ? `Não foi para a 123log: ${s.message ?? 'confira na tela do pedido.'}` : 'Na fila da 123log: o Nutra conclui em alguns minutos.' };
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
