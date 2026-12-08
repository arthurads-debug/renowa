import type { Tx } from '@nutra/database';
import { businessDate, MENU } from '@nutra/shared';
import { listAudit } from './audit';
import { listAutomations } from './automations';
import { conversationSummary } from './conversations';
import { dashboardSummary, salesReport } from './dashboards';
import { listFunnels } from './funnels';
import { getBoard, listKits, listProducts } from './commercial';
import { listIntegrations } from './integrations';
import { listInvoices } from './invoices';
import { listIncidents, listReturns, logisticsSummary } from './logistics';
import { financeSummary, listFrustrated, listPayables, listPayments, listReceivables } from './finance';
import { capiSummary, trackingSummary, trafficDashboard } from './marketing';
import { monitoringSummary } from './monitoring';
import { salesMap } from './sales-map';
import { sellerPanel } from './seller-panel';
import { listMembers } from './organizations';
import { commissionReport, listAwards, listNotifications, listTasks } from './team';

/**
 * Consultas da Cláudia em cada aba do Nutra. Usam as mesmas funções das telas, na transação da pessoa logada:
 * quem não tem permissão para uma área recebe o mesmo "sem permissão" da tela.
 */
export interface ClaudiaPeriod { de: string; ate: string; agrupar: 'day' | 'seller' | 'product' }

const top = <T>(rows: T[], n = 15) => rows.slice(0, n);

export const CLAUDIA_AREAS: Record<string, { tab: string; run: (tx: Tx, org: string, p: ClaudiaPeriod) => Promise<unknown> }> = {
  meu_painel: { tab: 'Meu painel (do vendedor logado: vendas de hoje e do mês, metas diária/semanal/mensal, leads urgentes, pendências, faixas de faturamento e posição no ranking; valores em centavos)', run: (tx, org) => sellerPanel(tx, org) },
  visao_geral: { tab: 'Visão geral', run: (tx, org) => dashboardSummary(tx, org) },
  mapa_vendas: { tab: 'Mapa de vendas (pedidos enviados por cidade/estado: entregues, a caminho, frustrados)', run: async (tx, org, p) => { const m = await salesMap(tx, org, { from: p.de, to: p.ate }); return { totais: m.totals, cidades: top(m.cities, 30), estados: m.states }; } },
  relatorio_vendas: { tab: 'Relatórios', run: (tx, org, p) => salesReport(tx, org, { from: p.de, to: p.ate, group: p.agrupar }) },
  atendimentos: { tab: 'Atendimentos', run: (tx, org) => conversationSummary(tx, org) },
  automacoes: { tab: 'Automações WhatsApp', run: async (tx, org) => top(await listAutomations(tx, org), 30) },
  crm_funis: { tab: 'CRM e funis', run: async (tx, org) => ({ funis: top(await listFunnels(tx, org), 20), quadro: await getBoard(tx, org) }) },
  produtos: { tab: 'Produtos e kits', run: async (tx, org) => ({ produtos: top(await listProducts(tx, org), 40), kits: top(await listKits(tx, org), 20) }) },
  logistica: { tab: 'Rastreamento', run: (tx, org) => logisticsSummary(tx, org) },
  ocorrencias: { tab: 'Ocorrências', run: async (tx, org) => top(await listIncidents(tx, org, {})) },
  devolucoes: { tab: 'Devoluções', run: async (tx, org) => top(await listReturns(tx, org, {})) },
  trafego: { tab: 'Visão de tráfego', run: (tx, org, p) => trafficDashboard(tx, org, { from: p.de, to: p.ate }) },
  tracking: { tab: 'Tracking', run: async (tx, org, p) => ({ rastreio: await trackingSummary(tx, org, { from: p.de, to: p.ate }), conversoes_meta: await capiSummary(tx, org) }) },
  financeiro: { tab: 'Visão financeira', run: (tx, org) => financeSummary(tx, org) },
  contas_a_receber: { tab: 'Contas a receber', run: async (tx, org) => { const r = await listReceivables(tx, org, {}); return { ...r, rows: top(r.rows) }; } },
  recebimentos: { tab: 'Recebimentos', run: async (tx, org) => { const r = await listPayments(tx, org, {}); return { ...r, rows: top(r.rows) }; } },
  frustrados: { tab: 'Pedidos frustrados', run: async (tx, org) => { const r = await listFrustrated(tx, org, {}); return { ...r, rows: top(r.rows) }; } },
  contas_a_pagar: { tab: 'Contas a pagar', run: async (tx, org) => { const r = await listPayables(tx, org, {}); return { ...r, rows: top(r.rows) }; } },
  notas_fiscais: { tab: 'Notas fiscais', run: async (tx, org) => top(await listInvoices(tx, org)) },
  minhas_tarefas: { tab: 'Tarefas (minhas)', run: async (tx, org) => top(await listTasks(tx, org, { scope: 'mine', status: 'open' }), 30) },
  tarefas: { tab: 'Tarefas (todas que a pessoa vê)', run: async (tx, org) => top(await listTasks(tx, org, { scope: 'all', status: 'open' }), 30) },
  notificacoes: { tab: 'Notificações', run: async (tx, org) => top(await listNotifications(tx, org, 20), 20) },
  equipe: { tab: 'Colaboradores', run: (tx, org) => listMembers(tx, org) },
  comissoes: { tab: 'Comissões', run: (tx, org, p) => commissionReport(tx, org, { from: p.de, to: p.ate }) },
  premiacoes: { tab: 'Premiações', run: async (tx, org) => top(await listAwards(tx, org), 20) },
  integracoes: { tab: 'Integrações', run: (tx, org) => listIntegrations(tx, org) },
  auditoria: { tab: 'Auditoria', run: async (tx, org) => top(await listAudit(tx, org, {}), 20) },
  monitoramento: { tab: 'Monitoramento', run: (tx, org) => monitoringSummary(tx, org) },
};

/** Primeiro dia do mês até hoje, quando a pessoa não diz o período. */
export function claudiaDefaultPeriod(now = new Date()): { de: string; ate: string } {
  const today = businessDate(now);
  return { de: `${today.slice(0, 8)}01`, ate: today };
}

/** Mapa das abas para a Cláudia orientar as pessoas ("onde vejo…?"). */
export function claudiaSiteMap(): string {
  return MENU.map((s) => `${s.label}: ${s.items.filter((i) => i.status === 'available').map((i) => `${i.label} (${i.href})`).join(', ')}`).join('\n');
}
