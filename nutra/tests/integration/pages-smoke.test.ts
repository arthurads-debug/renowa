import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, Tx } from '@nutra/database';
import { MENU, ROLE_KEYS, ROLES, type RoleKey } from '@nutra/shared';
import {
  addMember, sellerPanel, sellerTargetsOverview, listRevenueTiers, listTierAchievements, commissionReport, createCustomer, createOrder, createOrganization, dashboardSummary, getBoard, getCustomer, getOrder, goalProgress,
  listActiveMembers, listAwards, listIncidents, listReturns, listShipments, logisticsSummary, orderLogistics, listCommissionPlans, listCustomers, listKits, listNotifications, listOrders, listProducts, listTasks, realtimeSnapshot, flowSnapshot,
  profitReport, salesFunnelCampaigns, salesFunnelReport, salesReport, saveProduct, teamPerformance, transitionOrder, unreadCount,
  dre, financeSummary, listFrustrated, listPayables, listPayments, listReceivables,
  conversationSummary, conversationSettings, listConversations,
  listAdSpend, listCampaigns, marketingReport, trackingSummary, listAdLogins, listAdAccounts, listPlatformCampaigns, adAppStatus, amPlatformAdmin,
  executiveSummary, salesMap,
  listAutomations, listAutomationRuns, whatsappConnection,
  flowDashboard, listFlows, listFlowSessions, listFlowCredentials, listFlowWebhooks, listAiAgents, listKnowledgeDocs, getFlowOrgSettings, listDepartments, listFlowSuppressions, flowEditorOptions, listFlowErrors, listInvoices, ordersWithoutInvoice, stockOverview, stockMovements, stockReport,
} from '@nutra/domain';
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem' }).format(new Date());

/**
 * Para cada cargo, todo item de menu "available" que ele enxerga precisa carregar sem erro
 * (as mesmas consultas que a página faz no servidor). Itens sem permissão não aparecem no menu.
 */
d('Telas do menu carregam para cada cargo (Postgres real)', () => {
  let db: Db; let org: string; let customerId: string; let orderId: string;
  const users = {} as Record<RoleKey, { id: string; email: string }>;
  const period = () => ({ from: `${day().slice(0, 8)}01`, to: day() });
  const LOADERS: Record<string, (tx: Tx, perms: Set<string>) => Promise<unknown>> = {
    'meu-painel': (tx) => sellerPanel(tx, org),
    'visao-geral': (tx) => dashboardSummary(tx, org),
    mapa: (tx) => salesMap(tx, org, period()),
    'tempo-real': async (tx) => { await realtimeSnapshot(tx, org); return flowSnapshot(tx, org); },
    notificacoes: async (tx) => { await listNotifications(tx, org); await unreadCount(tx, org); },
    crm: async (tx, p) => { await getBoard(tx, org); if (p.has('crm.manage')) await listActiveMembers(tx, org); },
    clientes: async (tx, p) => { await listCustomers(tx, org, { q: 'Teste' }); await getCustomer(tx, org, customerId); if (p.has('orders.read')) await listOrders(tx, org, { customerId }); },
    pedidos: async (tx) => { await listOrders(tx, org, { commercial: 'confirmed', mine: '1' }); await getOrder(tx, org, orderId); await orderLogistics(tx, org, orderId); },
    rastreamento: async (tx) => { await logisticsSummary(tx, org); await listShipments(tx, org, { status: 'active', q: 'Teste' }); await listShipments(tx, org, { status: 'stalled' }); },
    ocorrencias: async (tx, p) => { await listIncidents(tx, org, { status: 'active' }); if (p.has('logistics.manage')) await listActiveMembers(tx, org); },
    devolucoes: async (tx) => { await listReturns(tx, org, { status: 'active' }); await listReturns(tx, org, { status: 'all' }); },
    tarefas: async (tx) => { await listTasks(tx, org, { scope: 'mine', status: 'open' }); await listTasks(tx, org, { scope: 'all', status: 'done' }); },
    produtos: async (tx) => { await listProducts(tx, org); await listKits(tx, org); },
    funil: async (tx, p) => { await salesFunnelReport(tx, org, period(), p.has('marketing.read')); if (p.has('marketing.read')) await salesFunnelCampaigns(tx, org, period()); },
    relatorios: async (tx, p) => { if (p.has('finance.read')) await profitReport(tx, org, period()); for (const group of ['day', 'seller', 'product']) await salesReport(tx, org, { ...period(), group }); await stockReport(tx, org, period()); },
    estoque: async (tx) => { await stockOverview(tx, org); await stockMovements(tx, org, { limit: 30 }); },
    colaboradores: async (tx) => { await listActiveMembers(tx, org); await teamPerformance(tx, org, period()); },
    desempenho: (tx) => teamPerformance(tx, org, period()),
    comissoes: async (tx) => { await commissionReport(tx, org, period()); await listCommissionPlans(tx, org); },
    metas: async (tx) => { await goalProgress(tx, org); await listActiveMembers(tx, org); await sellerTargetsOverview(tx, org); },
    premiacoes: async (tx) => { await listAwards(tx, org); await goalProgress(tx, org); await listRevenueTiers(tx, org); await listTierAchievements(tx, org); },
    'fin-visao': (tx) => financeSummary(tx, org),
    receber: async (tx) => { await listReceivables(tx, org, { bucket: 'overdue', q: 'Teste' }); await listReceivables(tx, org, { bucket: 'all' }); },
    pagamentos: (tx) => listPayments(tx, org, { ...period(), method: 'pix', reconciled: 'all' }),
    conciliacao: async (tx) => { await listPayments(tx, org, { reconciled: 'no' }); await listPayments(tx, org, { reconciled: 'yes' }); },
    frustrados: (tx) => listFrustrated(tx, org, { q: 'Teste' }),
    pagar: async (tx) => { await listPayables(tx, org, { status: 'overdue', category: 'rent' }); await listPayables(tx, org, { status: 'all' }); },
    dre: (tx) => dre(tx, org, period()),
    atendimentos: async (tx, p) => {
      await conversationSummary(tx, org);
      for (const box of ['mine', 'queue', 'open', 'pending', 'closed', 'all']) await listConversations(tx, org, { box, q: 'Teste' });
      if (p.has('conversations.assign')) await conversationSettings(tx, org);
    },
    trafego: async (tx) => {
      for (const group of ['campaign', 'platform', 'day']) await marketingReport(tx, org, { ...period(), group });
      await listCampaigns(tx, org, { includeArchived: true }); await listAdSpend(tx, org);
    },
    tracking: async (tx) => { await trackingSummary(tx, org, period()); await listCampaigns(tx, org); },
    conexoes: async (tx) => { await listAdLogins(tx, org); await listAdAccounts(tx, org); await listPlatformCampaigns(tx, org, 30); await listCampaigns(tx, org); await adAppStatus(tx); await amPlatformAdmin(tx); },
    automacoes: async (tx, perms) => {
      // Visão geral + as abas de Automações (fluxos, execuções, logs, credenciais, agentes, configurações, regras)
      await flowDashboard(tx, org, { from: new Date(Date.now() - 30 * 86_400_000), to: new Date() }); await listFlows(tx, org); await listFlowSessions(tx, org, {});
      await listFlowCredentials(tx, org); await listFlowWebhooks(tx, org); await listAiAgents(tx, org); await listKnowledgeDocs(tx, org);
      await getFlowOrgSettings(tx, org); await listDepartments(tx, org); await listFlowSuppressions(tx, org); await flowEditorOptions(tx, org);
      if (perms.has('automations.logs')) await listFlowErrors(tx, org, {});
      await listAutomations(tx, org); await listAutomationRuns(tx, org, 40); await whatsappConnection(tx, org);
    },
    notas: async (tx) => { await listInvoices(tx, org, ''); await ordersWithoutInvoice(tx, org, 200); },
  };

  beforeAll(async () => {
    db = testDb();
    users.owner = await createUser(db, 'smoke-owner');
    await allowOrgCreation(db, users.owner.id);
    org = await asUser(db, users.owner.id, (tx) => createOrganization(tx, { name: 'Smoke', slug: uniqueSlug('s') }));
    for (const r of ROLE_KEYS.filter((r) => r !== 'owner')) {
      users[r] = await createUser(db, `smoke-${r}`);
      await asUser(db, users.owner.id, (tx) => addMember(tx, org, { email: users[r].email, role: r }));
    }
    const p = await asUser(db, users.owner.id, (tx) => saveProduct(tx, org, null, { sku: 'SMK-1', name: 'Produto teste', priceCents: '10,00', costCents: '1', active: 'on' }));
    customerId = await asUser(db, users.owner.id, (tx) => createCustomer(tx, org, { name: 'Cliente Teste', tags: '' }));
    orderId = await asUser(db, users.owner.id, (tx) => createOrder(tx, org, { customerId, items: [{ productId: p, quantity: 2 }], discountCents: '0', shippingCents: '0' }));
    await asUser(db, users.owner.id, (tx) => transitionOrder(tx, org, { orderId, axis: 'commercial', to: 'confirmed' }));
  });
  afterAll(() => db.end());

  it('todo item disponível do menu tem tela com carregamento testado', () => {
    const available = MENU.flatMap((s) => s.items).filter((i) => i.status === 'available' && !i.href.startsWith('/admin'));
    expect(available.map((i) => i.key).sort()).toEqual(Object.keys(LOADERS).sort());
  });

  for (const role of ROLE_KEYS) {
    it(`cargo ${role}: o resumo executivo do Início carrega só com as áreas do cargo`, async () => {
      const perms = new Set<string>(ROLES[role].permissions);
      const s = await asUser(db, users[role].id, (tx) => executiveSummary(tx, org, perms));
      expect(s.sales === null).toBe(!perms.has('dashboard.read'));
      expect(s.traffic === null).toBe(!perms.has('marketing.read'));
      expect(s.finance === null).toBe(!perms.has('finance.read'));
      expect(s.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
    it(`cargo ${role}: telas visíveis carregam`, async () => {
      const perms = new Set<string>(ROLES[role].permissions);
      const visible = MENU.flatMap((s) => s.items).filter((i) => i.status === 'available' && LOADERS[i.key] && perms.has(i.permission));
      for (const item of visible) {
        await expect(asUser(db, users[role].id, (tx) => LOADERS[item.key]!(tx, perms)), `${role} → ${item.href}`).resolves.not.toThrow();
      }
    });
  }
});
