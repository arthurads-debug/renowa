import { describe, expect, it } from 'vitest';
import { buildMenu, desktopNav, desktopPlace, MENU, ROLES, ROLE_KEYS, SECTORS } from '@nutra/shared';

const perms = (r: (typeof ROLE_KEYS)[number]) => new Set<string>(ROLES[r].permissions as readonly string[]);
const navOf = (r: (typeof ROLE_KEYS)[number]) => desktopNav(buildMenu(perms(r), r));

describe('Barra lateral por setores', () => {
  it('toda tela do menu está em um setor, e um só', () => {
    expect(SECTORS.flatMap((s) => s.keys).sort()).toEqual(MENU.flatMap((s) => s.items.map((i) => i.key)).sort());
  });
  it('proprietário vê 8 itens', () => {
    expect(navOf('owner').map((e) => e.label)).toEqual(['Início', 'Vendas', 'Entregas', 'Marketing', 'Financeiro', 'Equipe', 'Configurações', 'Notificações']);
  });
  it('vendedor vê 5 itens; setor com uma tela só vira link direto', () => {
    const nav = navOf('seller');
    expect(nav.map((e) => e.label)).toEqual(['Início', 'Vendas', 'Produtos e kits', 'Comissões', 'Notificações']);
    expect(nav.filter((e) => e.items.length > 0).map((e) => e.label)).toEqual(['Vendas']);
    expect(nav[0]!.href).toBe('/vendedor');
  });
  it('nenhum cargo ganha nem perde tela', () => {
    for (const r of ROLE_KEYS) {
      const got = navOf(r).flatMap((e) => (e.items.length > 0 ? e.items.map((i) => i.href) : [e.href])).filter((h) => h !== '/').sort();
      expect(got, r).toEqual(buildMenu(perms(r), r).flatMap((s) => s.items).map((i) => i.href).sort());
    }
  });
  it('quem vê notificações tem o item fora de qualquer grupo', () => {
    for (const r of ROLE_KEYS) {
      if (!perms(r).has('notifications.read')) continue;
      expect(navOf(r).find((e) => e.key === 'notificacoes'), r).toMatchObject({ href: '/notificacoes', items: [] });
    }
  });
  it('acha o setor e a tela pela rota, inclusive em páginas de detalhe', () => {
    const nav = navOf('owner');
    expect(desktopPlace(nav, '/')).toEqual({ entry: 'inicio' });
    expect(desktopPlace(nav, '/financeiro')).toEqual({ entry: 'financeiro', item: 'fin-visao' });
    expect(desktopPlace(nav, '/financeiro/dre')).toEqual({ entry: 'financeiro', item: 'dre' });
    expect(desktopPlace(nav, '/pedidos/abc')).toEqual({ entry: 'vendas', item: 'pedidos' });
    expect(desktopPlace(nav, '/vendedor')).toEqual({ entry: 'inicio', item: 'meu-painel' });
    expect(desktopPlace(nav, '/vendedor/pedido')).toEqual({ entry: 'vendas', item: 'pedidos' });
    expect(desktopPlace(nav, '/notificacoes')).toEqual({ entry: 'notificacoes' });
    expect(desktopPlace(nav, '/menu')).toEqual({});
    expect(desktopPlace(navOf('seller'), '/vendedor')).toEqual({ entry: 'inicio' });
    expect(desktopPlace(navOf('seller'), '/equipe/comissoes')).toEqual({ entry: 'comissoes' });
  });
});
