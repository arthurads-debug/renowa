import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, MENU, ROLE_KEYS, ROLES, buildMenu, viewRole, canAssignRole, permissionsOf, rbacSeedSql, routePermission } from '@nutra/shared';

describe('RBAC', () => {
  it('tem exatamente 10 cargos', () => expect(ROLE_KEYS).toHaveLength(10));

  it('todo cargo só referencia permissões existentes', () => {
    for (const r of ROLE_KEYS) for (const p of ROLES[r].permissions) expect(ALL_PERMISSIONS).toContain(p);
  });

  it('proprietário tem todas as permissões', () => expect(permissionsOf('owner').size).toBe(ALL_PERMISSIONS.length));

  it('conta de TV só vê o modo TV e nenhum dado pessoal', () => {
    expect([...permissionsOf('tv')]).toEqual(['realtime.tv']);
    expect(buildMenu(permissionsOf('tv'))).toEqual([]);
  });

  it('analista não vê dados pessoais nem gerencia nada', () => {
    const p = permissionsOf('analyst');
    expect(p.has('customers.pii')).toBe(false);
    expect([...p].some((x) => x.endsWith('.manage'))).toBe(false);
  });

  it('impede atribuir cargo acima do próprio', () => {
    expect(canAssignRole('admin', 'owner')).toBe(false);
    expect(canAssignRole('owner', 'owner')).toBe(true);
    expect(canAssignRole('manager', 'admin')).toBe(false);
    expect(canAssignRole('manager', 'seller')).toBe(true);
  });

  it('semente SQL mais nova está igual à gerada a partir do código', () => {
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const latest = readdirSync(dir).filter((f) => /_rbac_seed.*\.sql$/.test(f)).sort().at(-1)!;
    const file = readFileSync(new URL(latest, dir), 'utf8');
    expect(file).toBe(rbacSeedSql());
  });
});

describe('Menu por permissão', () => {
  it('vendedor vê Vendas mas não Financeiro nem Configurações', () => {
    const keys = buildMenu(permissionsOf('seller')).map((s) => s.key);
    expect(keys).toContain('vendas');
    expect(keys).not.toContain('financeiro');
    expect(keys).not.toContain('administracao');
  });

  it('cargo vendedor recebe o menu enxuto, começando pelo Meu painel', () => {
    const items = buildMenu(permissionsOf('seller'), 'seller').flatMap((s) => s.items).map((i) => i.key);
    expect(items[0]).toBe('meu-painel');
    expect(items).toEqual(expect.arrayContaining(['atendimentos', 'pedidos', 'clientes', 'tarefas']));
    expect(items).not.toContain('crm');
    expect(items).not.toContain('estoque');
    expect(buildMenu(permissionsOf('owner'), 'owner').flatMap((s) => s.items).map((i) => i.key)).toContain('mapa');
  });

  it('só o proprietário alterna para o perfil de vendedor', () => {
    expect(viewRole('owner', 'seller')).toBe('seller');
    expect(viewRole('owner', undefined)).toBe('owner');
    expect(viewRole('admin', 'seller')).toBe('admin');
    expect(viewRole('manager', 'seller')).toBe('manager');
    expect(viewRole('seller', undefined)).toBe('seller');
    const items = buildMenu(permissionsOf('owner'), viewRole('owner', 'seller')).flatMap((s) => s.items).map((i) => i.key);
    expect(items[0]).toBe('meu-painel');
    expect(items).not.toContain('fin-visao');
  });

  it('financeiro vê conciliação; marketing não', () => {
    const has = (role: 'finance' | 'marketing') => buildMenu(permissionsOf(role)).flatMap((s) => s.items).some((i) => i.key === 'conciliacao');
    expect(has('finance')).toBe(true);
    expect(has('marketing')).toBe(false);
  });

  it('cada rota do menu é única e mapeia para sua permissão', () => {
    const hrefs = MENU.flatMap((s) => s.items.map((i) => i.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(routePermission('/financeiro/conciliacao')?.permission).toBe('finance.reconcile');
    expect(routePermission('/admin/auditoria/123')?.permission).toBe('audit.read');
    expect(routePermission('/inexistente')).toBeUndefined();
  });

  it('todas as fases (1 a 10) estão entregues: nenhum item do menu fica desabilitado', () => {
    // Integrações externas sem credencial mostram o passo a passo na própria tela, em vez de sumir do menu.
    for (const it of MENU.flatMap((s) => s.items)) expect(it.status, it.key).toBe('available');
  });
});
