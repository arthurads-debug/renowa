import type { Permission } from './rbac';

/** Estado real de cada módulo. Itens "planned" aparecem desabilitados com a fase. */
export type ModuleStatus = 'available' | 'planned';

export interface MenuItem {
  key: string;
  label: string;
  href: string;
  permission: Permission;
  phase: number;
  status: ModuleStatus;
}
export interface MenuSection { key: string; label: string; items: MenuItem[] }

const i = (key: string, label: string, href: string, permission: Permission, phase: number, status: ModuleStatus = 'planned'): MenuItem =>
  ({ key, label, href, permission, phase, status });

/**
 * Menu lateral, agrupado pelo jeito que a operação trabalha:
 * acompanhar → vender → entregar → anunciar → receber e pagar → equipe → configurar.
 */
export const MENU: MenuSection[] = [
  { key: 'painel', label: 'Painel', items: [
    i('meu-painel', 'Meu painel', '/vendedor', 'conversations.reply', 8, 'available'),
    i('visao-geral', 'Visão geral', '/visao-geral', 'dashboard.read', 9, 'available'),
    i('tempo-real', 'Tempo real', '/tempo-real', 'realtime.read', 9, 'available'),
    i('mapa', 'Mapa de vendas', '/mapa', 'reports.read', 11, 'available'),
    i('relatorios', 'Relatórios', '/relatorios', 'reports.read', 9, 'available'),
    i('notificacoes', 'Notificações', '/notificacoes', 'notifications.read', 8, 'available'),
  ] },
  { key: 'vendas', label: 'Vendas', items: [
    i('atendimentos', 'Atendimentos', '/atendimentos', 'conversations.read', 3, 'available'),
    i('pedidos', 'Pedidos', '/pedidos', 'orders.read', 2, 'available'),
    i('clientes', 'Clientes', '/clientes', 'customers.read', 2, 'available'),
    i('crm', 'CRM e funis', '/crm', 'crm.read', 2, 'available'),
    i('automacoes', 'Automações WhatsApp', '/automacoes', 'automations.read', 4, 'available'),
    i('tarefas', 'Tarefas', '/tarefas', 'tasks.read', 8, 'available'),
  ] },
  { key: 'entregas', label: 'Entregas e estoque', items: [
    i('rastreamento', 'Rastreamento', '/rastreamento', 'logistics.read', 5, 'available'),
    i('ocorrencias', 'Ocorrências', '/ocorrencias', 'logistics.read', 5, 'available'),
    i('devolucoes', 'Devoluções', '/devolucoes', 'logistics.read', 5, 'available'),
    i('produtos', 'Produtos e kits', '/produtos', 'products.read', 2, 'available'),
    i('estoque', 'Estoque inteligente', '/estoque', 'products.read', 5, 'available'),
  ] },
  { key: 'marketing', label: 'Marketing', items: [
    i('trafego', 'Visão de tráfego', '/trafego', 'marketing.read', 6, 'available'),
    i('conexoes', 'Contas de anúncio', '/trafego/conexoes', 'marketing.read', 6, 'available'),
    i('tracking', 'Tracking', '/tracking', 'tracking.read', 6, 'available'),
  ] },
  { key: 'financeiro', label: 'Financeiro', items: [
    i('fin-visao', 'Visão financeira', '/financeiro', 'finance.read', 7, 'available'),
    i('receber', 'Contas a receber', '/financeiro/receber', 'finance.read', 7, 'available'),
    i('pagamentos', 'Recebimentos', '/financeiro/pagamentos', 'finance.read', 7, 'available'),
    i('frustrados', 'Pedidos frustrados', '/financeiro/frustrados', 'finance.read', 7, 'available'),
    i('pagar', 'Contas a pagar', '/financeiro/pagar', 'finance.read', 7, 'available'),
    i('conciliacao', 'Conciliação', '/financeiro/conciliacao', 'finance.reconcile', 7, 'available'),
    i('notas', 'Notas fiscais', '/financeiro/notas', 'invoices.manage', 7, 'available'),
    i('dre', 'DRE', '/financeiro/dre', 'finance.read', 7, 'available'),
  ] },
  { key: 'equipe', label: 'Equipe', items: [
    i('colaboradores', 'Colaboradores', '/equipe', 'team.read', 8, 'available'),
    i('desempenho', 'Desempenho', '/equipe/desempenho', 'team.read', 8, 'available'),
    i('metas', 'Metas', '/equipe/metas', 'goals.manage', 8, 'available'),
    i('comissoes', 'Comissões', '/equipe/comissoes', 'commissions.read', 8, 'available'),
    i('premiacoes', 'Premiações', '/equipe/premiacoes', 'goals.manage', 8, 'available'),
  ] },
  { key: 'administracao', label: 'Configurações', items: [
    i('integracoes', 'Integrações', '/admin/integracoes', 'integrations.read', 1, 'available'),
    i('ia', 'IA', '/admin/ia', 'ai.manage', 10, 'available'),
    i('permissoes', 'Permissões', '/admin/permissoes', 'permissions.read', 1, 'available'),
    i('configuracoes', 'Configurações gerais', '/admin/configuracoes', 'settings.manage', 1, 'available'),
    i('auditoria', 'Auditoria', '/admin/auditoria', 'audit.read', 1, 'available'),
    i('monitoramento', 'Monitoramento', '/admin/monitoramento', 'monitoring.read', 1, 'available'),
  ] },
];

/** Vendedor vê só o que usa no dia a dia (o resto continua protegido pelas permissões). */
export const SELLER_MENU_KEYS: ReadonlySet<string> = new Set(['meu-painel', 'notificacoes', 'atendimentos', 'pedidos', 'clientes', 'tarefas', 'produtos', 'comissoes']);

/** Perfil da tela: o proprietário pode alternar para ver como vendedor (só muda a tela; as permissões seguem as do cargo). */
export type ViewMode = 'owner' | 'seller';
export function viewRole(role: string, view: string | undefined): string {
  return role === 'owner' && view === 'seller' ? 'seller' : role;
}

/** Menu visível para um conjunto de permissões (seções vazias somem). Com o cargo vendedor, o menu enxuto. */
export function buildMenu(perms: ReadonlySet<string>, role?: string): MenuSection[] {
  return MENU.map((s) => ({ ...s, items: s.items.filter((it) => perms.has(it.permission) && (role !== 'seller' || SELLER_MENU_KEYS.has(it.key))) }))
    .filter((s) => s.items.length > 0);
}

/** Encontra o item de menu que protege uma rota (prefixo mais longo). */
export function routePermission(pathname: string): MenuItem | undefined {
  let best: MenuItem | undefined;
  for (const s of MENU) for (const it of s.items) {
    if ((pathname === it.href || pathname.startsWith(it.href + '/')) && (!best || it.href.length > best.href.length)) best = it;
  }
  return best;
}
