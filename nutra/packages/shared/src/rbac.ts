/**
 * Fonte única dos cargos e permissões do Nutra.
 * A semente SQL (supabase/migrations/*_rbac_seed.sql) é gerada a partir daqui
 * por `npm run gen:rbac`, e um teste de integração compara banco × código.
 */

export const PERMISSIONS = {
  // Principal
  'dashboard.read': ['principal', 'Ver visão geral'],
  'realtime.read': ['principal', 'Ver painel tempo real'],
  'realtime.tv': ['principal', 'Abrir modo TV (sem dados pessoais)'],
  'notifications.read': ['principal', 'Ver notificações'],
  // Comercial
  'conversations.read': ['comercial', 'Ver atendimentos'],
  'conversations.reply': ['comercial', 'Responder atendimentos'],
  'conversations.assign': ['comercial', 'Atribuir e transferir atendimentos'],
  'conversations.read_all': ['comercial', 'Ver atendimentos de toda a equipe'],
  'automations.read': ['comercial', 'Ver automações'],
  'automations.manage': ['comercial', 'Criar e publicar automações'],
  'automations.create': ['comercial', 'Criar fluxos de automação'],
  'automations.edit': ['comercial', 'Editar fluxos de automação'],
  'automations.test': ['comercial', 'Testar fluxos no simulador'],
  'automations.publish': ['comercial', 'Publicar e restaurar versões de fluxos'],
  'automations.pause': ['comercial', 'Pausar, retomar e cancelar execuções de fluxos'],
  'automations.logs': ['comercial', 'Ver histórico detalhado e erros dos fluxos'],
  'automations.integrations': ['administracao', 'Administrar credenciais, webhooks e agentes de IA dos fluxos'],
  'crm.read': ['comercial', 'Ver CRM e funis'],
  'crm.manage': ['comercial', 'Configurar funis'],
  'customers.read': ['comercial', 'Ver clientes'],
  'customers.manage': ['comercial', 'Editar clientes'],
  'customers.pii': ['comercial', 'Ver dados pessoais completos (CPF, endereço)'],
  'orders.read': ['comercial', 'Ver pedidos'],
  'orders.create': ['comercial', 'Criar pedidos'],
  'orders.manage': ['comercial', 'Alterar e cancelar pedidos'],
  'tasks.read': ['comercial', 'Ver tarefas'],
  'tasks.manage': ['comercial', 'Criar e atribuir tarefas'],
  // Logística
  'logistics.read': ['logistica', 'Ver rastreamento, ocorrências e devoluções'],
  'logistics.manage': ['logistica', 'Tratar ocorrências e devoluções'],
  'products.read': ['logistica', 'Ver produtos e kits'],
  'products.manage': ['logistica', 'Editar produtos e kits'],
  // Marketing
  'marketing.read': ['marketing', 'Ver tráfego e campanhas'],
  'marketing.manage': ['marketing', 'Gerenciar contas e ativos de anúncios'],
  'tracking.read': ['marketing', 'Ver tracking e atribuição'],
  'reports.read': ['marketing', 'Ver relatórios'],
  // Financeiro
  'finance.read': ['financeiro', 'Ver financeiro'],
  'finance.manage': ['financeiro', 'Lançar e estornar no financeiro'],
  'finance.reconcile': ['financeiro', 'Conciliar recebimentos'],
  'invoices.manage': ['financeiro', 'Emitir e cancelar notas fiscais'],
  // Equipe
  'team.read': ['equipe', 'Ver colaboradores e desempenho'],
  'team.manage': ['equipe', 'Gerenciar colaboradores'],
  'commissions.read': ['equipe', 'Ver comissões'],
  'commissions.manage': ['equipe', 'Configurar regras de comissão'],
  'goals.manage': ['equipe', 'Configurar metas e premiações'],
  // Administração
  'ai.use': ['administracao', 'Usar o assistente de IA'],
  'ai.manage': ['administracao', 'Configurar IA e ferramentas autorizadas'],
  'integrations.read': ['administracao', 'Ver integrações'],
  'integrations.manage': ['administracao', 'Conectar e desconectar integrações'],
  'permissions.read': ['administracao', 'Ver membros e cargos'],
  'permissions.manage': ['administracao', 'Gerenciar membros e cargos'],
  'settings.manage': ['administracao', 'Alterar configurações da organização'],
  'audit.read': ['administracao', 'Ver auditoria'],
  'monitoring.read': ['administracao', 'Ver monitoramento técnico'],
} as const satisfies Record<string, readonly [string, string]>;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

const P = <T extends Permission[]>(...p: T) => p;

const READ_COMMERCIAL = P('dashboard.read', 'notifications.read', 'conversations.read', 'crm.read',
  'customers.read', 'orders.read', 'tasks.read', 'products.read', 'ai.use');

export const ROLES = {
  owner: { name: 'Proprietário', rank: 100, description: 'Acesso total, inclusive cargos e configurações.', permissions: ALL_PERMISSIONS },
  admin: {
    name: 'Administrador', rank: 90, description: 'Administra tudo, exceto atribuir o cargo de proprietário.',
    permissions: ALL_PERMISSIONS,
  },
  manager: {
    name: 'Gerente', rank: 70, description: 'Gestão comercial, equipe, metas e indicadores.',
    permissions: P(...READ_COMMERCIAL, 'realtime.read', 'realtime.tv', 'conversations.reply', 'conversations.assign',
      'conversations.read_all', 'automations.read', 'automations.manage', 'automations.create', 'automations.edit',
      'automations.test', 'automations.publish', 'automations.pause', 'automations.logs', 'automations.integrations', 'crm.manage', 'customers.manage', 'customers.pii',
      'orders.create', 'orders.manage', 'tasks.manage', 'logistics.read', 'marketing.read', 'tracking.read', 'reports.read',
      'finance.read', 'team.read', 'team.manage', 'commissions.read', 'goals.manage', 'permissions.read', 'integrations.read'),
  },
  supervisor: {
    name: 'Supervisor de atendimento', rank: 60, description: 'Acompanha a fila e distribui atendimentos.',
    permissions: P(...READ_COMMERCIAL, 'realtime.read', 'realtime.tv', 'conversations.reply', 'conversations.assign',
      'conversations.read_all', 'automations.read', 'automations.test', 'automations.pause', 'automations.logs', 'customers.manage',
      'customers.pii', 'orders.create', 'orders.manage', 'tasks.manage', 'logistics.read', 'team.read', 'commissions.read'),
  },
  seller: {
    name: 'Vendedor', rank: 40, description: 'Atende as próprias conversas e cria pedidos.',
    permissions: P(...READ_COMMERCIAL, 'conversations.reply', 'customers.manage', 'customers.pii', 'orders.create',
      'tasks.manage', 'commissions.read'),
  },
  logistics: {
    name: 'Logística', rank: 40, description: 'Rastreamento, ocorrências, devoluções e produtos.',
    permissions: P('dashboard.read', 'notifications.read', 'orders.read', 'customers.read', 'customers.pii', 'tasks.read',
      'tasks.manage', 'logistics.read', 'logistics.manage', 'products.read', 'products.manage'),
  },
  finance: {
    name: 'Financeiro', rank: 50, description: 'Recebimentos, conciliação, notas fiscais e DRE.',
    permissions: P('dashboard.read', 'notifications.read', 'orders.read', 'customers.read', 'customers.pii', 'tasks.read',
      'tasks.manage', 'finance.read', 'finance.manage', 'finance.reconcile', 'invoices.manage', 'commissions.read',
      'commissions.manage', 'reports.read'),
  },
  marketing: {
    name: 'Marketing', rank: 40, description: 'Tráfego pago, tracking e relatórios.',
    permissions: P('dashboard.read', 'notifications.read', 'marketing.read', 'marketing.manage', 'tracking.read',
      'reports.read', 'tasks.read', 'ai.use'),
  },
  analyst: {
    name: 'Analista', rank: 20, description: 'Somente leitura de indicadores, sem dados pessoais.',
    permissions: P('dashboard.read', 'realtime.read', 'notifications.read', 'orders.read', 'marketing.read', 'tracking.read',
      'reports.read', 'finance.read', 'team.read'),
  },
  tv: {
    name: 'Painel TV', rank: 10, description: 'Conta de tela: apenas o modo TV, sem dados pessoais.',
    permissions: P('realtime.tv'),
  },
} as const satisfies Record<string, { name: string; rank: number; description: string; permissions: readonly Permission[] }>;

export type RoleKey = keyof typeof ROLES;
export const ROLE_KEYS = Object.keys(ROLES) as RoleKey[];

export function permissionsOf(role: RoleKey): ReadonlySet<Permission> {
  return new Set(ROLES[role].permissions);
}

export function can(perms: ReadonlySet<string> | readonly string[], perm: Permission): boolean {
  return Array.isArray(perms) ? perms.includes(perm) : (perms as ReadonlySet<string>).has(perm);
}

/** Pode `actor` atribuir/alterar o cargo `target`? (espelha private.guard_membership) */
export function canAssignRole(actor: RoleKey, target: RoleKey): boolean {
  return ROLES[target].rank <= ROLES[actor].rank;
}

export function isRoleKey(v: unknown): v is RoleKey {
  return typeof v === 'string' && v in ROLES;
}

/** Gera o SQL de semente do catálogo (usado pelo gerador e pelo teste). */
export function rbacSeedSql(): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const lines: string[] = ['-- GERADO por scripts/gen-rbac.ts a partir de packages/shared/src/rbac.ts. Não edite à mão.'];
  lines.push('insert into public.roles (key, name, description, rank) values');
  lines.push(ROLE_KEYS.map((k) => `  (${q(k)}, ${q(ROLES[k].name)}, ${q(ROLES[k].description)}, ${ROLES[k].rank})`).join(',\n') +
    '\non conflict (key) do update set name = excluded.name, description = excluded.description, rank = excluded.rank;');
  lines.push('insert into public.permissions (key, module, description) values');
  lines.push(ALL_PERMISSIONS.map((p) => `  (${q(p)}, ${q(PERMISSIONS[p][0])}, ${q(PERMISSIONS[p][1])})`).join(',\n') +
    '\non conflict (key) do update set module = excluded.module, description = excluded.description;');
  lines.push('delete from public.role_permissions;');
  lines.push('insert into public.role_permissions (role_key, permission_key) values');
  lines.push(ROLE_KEYS.flatMap((r) => [...new Set(ROLES[r].permissions)].map((p) => `  (${q(r)}, ${q(p)})`)).join(',\n') + ';');
  return lines.join('\n') + '\n';
}
