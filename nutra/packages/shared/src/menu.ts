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
    i('funil', 'Funil de vendas', '/funil', 'reports.read', 11, 'available'),
    i('relatorios', 'Relatórios', '/relatorios', 'reports.read', 9, 'available'),
    i('notificacoes', 'Notificações', '/notificacoes', 'notifications.read', 8, 'available'),
  ] },
  { key: 'vendas', label: 'Vendas', items: [
    i('atendimentos', 'Atendimentos', '/atendimentos', 'conversations.read', 3, 'available'),
    i('pedidos', 'Pedidos', '/pedidos', 'orders.read', 2, 'available'),
    i('clientes', 'Clientes', '/clientes', 'customers.read', 2, 'available'),
    i('crm', 'CRM e funis', '/crm', 'crm.read', 2, 'available'),
    i('automacoes', 'Automações', '/automacoes', 'automations.read', 4, 'available'),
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
    i('receber', 'Receber de clientes', '/financeiro/receber', 'finance.read', 7, 'available'),
    i('pagar', 'Despesas', '/financeiro/pagar', 'finance.read', 7, 'available'),
    i('frustrados', 'Pedidos frustrados', '/financeiro/frustrados', 'finance.read', 7, 'available'),
    i('pagamentos', 'Recebimentos', '/financeiro/pagamentos', 'finance.read', 7, 'available'),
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

// ---------------------------------------------------------------------
// Computador: a barra lateral mostra um item por setor; as telas abrem dentro dele.
// ---------------------------------------------------------------------
/** Setores da barra lateral. O teste confere que nenhuma tela ficou de fora nem repetida. */
export const SECTORS: readonly { key: string; label: string; keys: readonly string[] }[] = [
  { key: 'inicio', label: 'Início', keys: ['visao-geral', 'meu-painel', 'tempo-real', 'mapa', 'funil', 'relatorios'] },
  { key: 'vendas', label: 'Vendas', keys: ['pedidos', 'atendimentos', 'clientes', 'crm', 'tarefas', 'automacoes'] },
  { key: 'entregas', label: 'Entregas', keys: ['rastreamento', 'ocorrencias', 'devolucoes', 'estoque', 'produtos'] },
  { key: 'marketing', label: 'Marketing', keys: ['trafego', 'conexoes', 'tracking'] },
  { key: 'financeiro', label: 'Financeiro', keys: ['fin-visao', 'receber', 'pagar', 'pagamentos', 'frustrados', 'conciliacao', 'notas', 'dre'] },
  { key: 'equipe', label: 'Equipe', keys: ['colaboradores', 'desempenho', 'metas', 'comissoes', 'premiacoes'] },
  { key: 'administracao', label: 'Configurações', keys: ['configuracoes', 'integracoes', 'ia', 'permissoes', 'auditoria', 'monitoramento'] },
  { key: 'notificacoes', label: 'Notificações', keys: ['notificacoes'] },
];

/** Linha da barra: link direto (`href`), setor com telas (`items`) ou os dois (Início). */
export interface NavEntry { key: string; label: string; href?: string; items: MenuItem[] }

/** Monta a barra a partir do menu que a pessoa já pode ver (buildMenu). Setor com uma tela só vira link direto. */
export function desktopNav(menu: MenuSection[]): NavEntry[] {
  const by = new Map(menu.flatMap((s) => s.items).map((it) => [it.key, it]));
  return SECTORS.flatMap((s): NavEntry[] => {
    const items = s.keys.map((k) => by.get(k)).filter((x): x is MenuItem => x !== undefined);
    const only = items.length === 1 && items[0]!.status === 'available' ? items[0]! : undefined;
    const direct: NavEntry[] = only ? [{ key: only.key, label: only.label, href: only.href, items: [] }] : [];
    if (s.key === 'inicio') {
      // para o vendedor, Início já é o painel dele
      if (only?.key === 'meu-painel') return [{ key: s.key, label: s.label, href: only.href, items: [] }];
      return [{ key: s.key, label: s.label, href: '/', items: only ? [] : items }, ...direct];
    }
    if (only) return direct;
    return items.length > 0 ? [{ key: s.key, label: s.label, items }] : [];
  });
}

/** Linha da barra (e tela dentro dela) de uma rota: vale o endereço mais específico, então detalhes acendem a tela de origem. */
export function desktopPlace(nav: NavEntry[], path: string): { entry?: string; item?: string } {
  // o pedido novo do vendedor pertence a Pedidos
  const p = at(path, '/vendedor/pedido') ? '/pedidos' : path;
  let best: { entry: string; item?: string } | undefined; let size = 0;
  const see = (href: string, entry: string, item?: string) => {
    if ((href === '/' ? p === '/' : at(p, href)) && href.length > size) { best = item ? { entry, item } : { entry }; size = href.length; }
  };
  for (const e of nav) {
    if (e.href) see(e.href, e.key);
    for (const it of e.items) see(it.href, e.key, it.key);
  }
  return best ?? {};
}

// ---------------------------------------------------------------------
// Celular: as mesmas telas em 5 abas. Cada item do MENU fica em um lugar só.
// ---------------------------------------------------------------------
export type MobileTabKey = 'inicio' | 'vendas' | 'entregas' | 'resultados' | 'menu';
export interface MobileSub { label: string; href: string; items: MenuItem[] }
export interface MobileTab { key: MobileTabKey; label: string; icon: string; href: string; subs: MobileSub[] }
export interface MobileNav { home: MenuItem[]; tabs: MobileTab[]; groups: { label: string; items: MenuItem[] }[] }

const HOME_KEYS = ['meu-painel', 'visao-geral', 'tempo-real', 'mapa', 'notificacoes'] as const;
const TABS: { key: MobileTabKey; label: string; icon: string; subs: { label: string; keys: string[]; href?: string }[] }[] = [
  { key: 'vendas', label: 'Vendas', icon: 'bag', subs: [
    { label: 'Pedidos', keys: ['pedidos'] }, { label: 'Conversas', keys: ['atendimentos'] }, { label: 'Clientes', keys: ['clientes'] },
    { label: 'CRM', keys: ['crm'] }, { label: 'Tarefas', keys: ['tarefas'] }] },
  { key: 'entregas', label: 'Entregas', icon: 'logistica', subs: [
    { label: 'Rastreio', keys: ['rastreamento'] }, { label: 'Problemas', keys: ['ocorrencias', 'devolucoes'] }, { label: 'Estoque', keys: ['estoque', 'produtos'] }] },
  { key: 'resultados', label: 'Resultados', icon: 'chart', subs: [
    // com acesso ao financeiro, Relatórios abre direto em custos e lucro
    { label: 'Lucro', keys: ['relatorios', 'dre'] }, { label: 'Funil', keys: ['funil'] }, { label: 'Anúncios', keys: ['trafego', 'conexoes', 'tracking'] },
    { label: 'Financeiro', keys: ['fin-visao', 'receber', 'pagar', 'pagamentos', 'frustrados', 'conciliacao', 'notas'] }] },
];
const GROUPS: { label: string; keys: string[] }[] = [
  { label: 'Equipe', keys: ['colaboradores', 'desempenho', 'metas', 'comissoes', 'premiacoes'] },
  { label: 'Automações e IA', keys: ['automacoes', 'ia'] },
  { label: 'Configurações', keys: ['integracoes', 'permissoes', 'configuracoes', 'auditoria', 'monitoramento'] },
];
/** Onde cada tela fica no celular (chave do item → aba). O teste confere que nenhuma tela ficou de fora nem repetida. */
export const MOBILE_PLACES: [string, string][] = [
  ...HOME_KEYS.map((k): [string, string] => [k, 'inicio']), ...TABS.flatMap((t) => t.subs.flatMap((s) => s.keys.map((k): [string, string] => [k, t.key]))),
  ...GROUPS.flatMap((g) => g.keys.map((k): [string, string] => [k, 'menu'])),
];

/** Monta as abas a partir do menu que a pessoa já pode ver (buildMenu). Aba que ficaria com uma tela só vai para a aba Menu. */
export function mobileNav(menu: MenuSection[]): MobileNav {
  const by = new Map(menu.flatMap((s) => s.items).filter((it) => it.status === 'available').map((it) => [it.key, it]));
  const pick = (keys: readonly string[]) => keys.map((k) => by.get(k)).filter((x): x is MenuItem => x !== undefined);
  const tabs: MobileTab[] = [{ key: 'inicio', label: 'Início', icon: 'home', href: '/', subs: [] }];
  const loose: MenuItem[] = [];
  for (const t of TABS) {
    const subs = t.subs.map((s) => ({ label: s.label, items: pick(s.keys) })).filter((s) => s.items.length > 0)
      .map((s) => ({ ...s, href: s.items[0]!.key === 'relatorios' && by.has('fin-visao') ? '/relatorios?por=custos&p=mes' : s.items[0]!.href }));
    const all = subs.flatMap((s) => s.items);
    if (all.length < 2) { loose.push(...all); continue; }
    tabs.push({ key: t.key, label: t.label, icon: t.icon, href: subs[0]!.href, subs });
  }
  tabs.push({ key: 'menu', label: 'Menu', icon: 'list', href: '/menu', subs: [] });
  const groups = [{ label: 'Mais telas', items: loose }, ...GROUPS.map((g) => ({ label: g.label, items: pick(g.keys) }))].filter((g) => g.items.length > 0);
  return { home: pick(HOME_KEYS), tabs, groups };
}

const at = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
/** Em qual aba (e subaba) está uma rota; `exact` = é a própria tela do menu, não um detalhe dentro dela. */
export function mobilePlace(nav: MobileNav, path: string): { tab: MobileTabKey; sub?: MobileSub; item?: MenuItem; exact: boolean } {
  if (path === '/' || path === '/menu') return { tab: path === '/' ? 'inicio' : 'menu', exact: true };
  if (path === '/perfil') return { tab: 'menu', exact: true };
  let best: { tab: MobileTabKey; sub?: MobileSub; item: MenuItem } | undefined;
  const see = (tab: MobileTabKey, item: MenuItem, sub?: MobileSub) => { if (at(path, item.href) && (!best || item.href.length > best.item.href.length)) best = { tab, sub, item }; };
  for (const t of nav.tabs) for (const s of t.subs) for (const it of s.items) see(t.key, it, s);
  for (const g of nav.groups) for (const it of g.items) see('menu', it);
  for (const it of nav.home) see('inicio', it);
  if (best && !(best.item.key === 'meu-painel')) return { ...best, exact: path === best.item.href };
  if (at(path, '/vendedor/pedido') && nav.tabs.some((t) => t.key === 'vendas')) return { tab: 'vendas', exact: false };
  return { tab: 'inicio', exact: path === '/vendedor' };
}
