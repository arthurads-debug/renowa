import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, MENU, ROLE_KEYS, ROLES, buildMenu, canAssignRole, permissionsOf, rbacSeedSql, routePermission } from '@nutra/shared';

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

  it('semente SQL versionada está igual à gerada a partir do código', () => {
    const file = readFileSync(new URL('../../supabase/migrations/20261202000200_rbac_seed.sql', import.meta.url), 'utf8');
    expect(file).toBe(rbacSeedSql());
  });
});

describe('Menu por permissão', () => {
  it('vendedor vê Comercial mas não Financeiro nem Administração', () => {
    const keys = buildMenu(permissionsOf('seller')).map((s) => s.key);
    expect(keys).toContain('comercial');
    expect(keys).not.toContain('financeiro');
    expect(keys).not.toContain('administracao');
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

  it('só módulos das fases entregues (1, 2, 3, 5, 6 e 7 parte interna, 8 e 9) estão marcados como disponíveis', () => {
    const delivered = new Set([1, 2, 3, 5, 6, 7, 8, 9]);
    // Notas fiscais (Fase 7) dependem do emissor externo, ainda não escolhido: seguem desabilitadas.
    // Meta Ads e Google Ads (Fase 6) dependem de OAuth com as contas reais: seguem desabilitados.
    const pending = new Set(['notas', 'meta-ads', 'google-ads']);
    for (const it of MENU.flatMap((s) => s.items)) expect(it.status === 'available', it.key).toBe(delivered.has(it.phase) && !pending.has(it.key));
  });
});
