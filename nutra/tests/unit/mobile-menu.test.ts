import { describe, expect, it } from 'vitest';
import { buildMenu, MENU, MOBILE_PLACES, mobileNav, mobilePlace, ROLES, ROLE_KEYS } from '@nutra/shared';

const perms = (r: (typeof ROLE_KEYS)[number]) => new Set<string>(ROLES[r].permissions as readonly string[]);

describe('Menu do celular', () => {
  it('toda tela do menu tem um lugar no celular, e um só', () => {
    const keys = MENU.flatMap((s) => s.items.map((i) => i.key)).sort();
    expect(MOBILE_PLACES.map(([k]) => k).sort()).toEqual(keys);
  });
  it('proprietário vê as 5 abas, e Lucro abre em custos do mês', () => {
    const nav = mobileNav(buildMenu(perms('owner'), 'owner'));
    expect(nav.tabs.map((t) => t.label)).toEqual(['Início', 'Vendas', 'Entregas', 'Resultados', 'Menu']);
    expect(nav.tabs[3]!.subs.map((s) => s.label)).toEqual(['Lucro', 'Funil', 'Anúncios', 'Financeiro']);
    expect(nav.tabs[3]!.href).toBe('/relatorios?por=custos&p=mes');
  });
  it('nenhum cargo ganha nem perde tela em relação ao menu do computador', () => {
    for (const r of ROLE_KEYS) {
      const menu = buildMenu(perms(r), r); const nav = mobileNav(menu);
      const home = new Set(MOBILE_PLACES.filter(([, t]) => t === 'inicio').map(([k]) => k));
      const got = [...nav.tabs.flatMap((t) => t.subs.flatMap((s) => s.items)), ...nav.groups.flatMap((g) => g.items)].map((i) => i.key).sort();
      expect(got).toEqual(menu.flatMap((s) => s.items).map((i) => i.key).filter((k) => !home.has(k)).sort());
    }
  });
  it('vendedora fica com Início, Vendas e Menu', () => {
    const nav = mobileNav(buildMenu(perms('seller'), 'seller'));
    expect(nav.tabs.map((t) => t.label)).toEqual(['Início', 'Vendas', 'Menu']);
    expect(nav.groups.flatMap((g) => g.items).map((i) => i.key)).toEqual(expect.arrayContaining(['produtos', 'comissoes']));
  });
  it('acha a aba pela rota: tela, detalhe e subtela', () => {
    const nav = mobileNav(buildMenu(perms('owner'), 'owner'));
    expect(mobilePlace(nav, '/pedidos')).toMatchObject({ tab: 'vendas', exact: true });
    expect(mobilePlace(nav, '/pedidos/abc')).toMatchObject({ tab: 'vendas', exact: false });
    expect(mobilePlace(nav, '/financeiro/dre').sub?.label).toBe('Lucro');
    expect(mobilePlace(nav, '/financeiro/receber').sub?.label).toBe('Financeiro');
    expect(mobilePlace(nav, '/devolucoes').sub?.label).toBe('Problemas');
    expect(mobilePlace(nav, '/equipe/metas')).toMatchObject({ tab: 'menu', exact: true });
    expect(mobilePlace(nav, '/vendedor/pedido')).toMatchObject({ tab: 'vendas', exact: false });
    expect(mobilePlace(nav, '/')).toMatchObject({ tab: 'inicio', exact: true });
  });
});
