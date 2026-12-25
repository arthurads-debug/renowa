/** Tema da tela, por aparelho (cookie). Sem escolha, abre no claro. */
export const THEME_COOKIE = 'nutra_theme';
export const THEMES = { light: 'Claro', dark: 'Escuro', auto: 'Automático' } as const;
export type Theme = keyof typeof THEMES;
export const themeFrom = (v: string | undefined): Theme => (v === 'dark' || v === 'auto' ? v : 'light');
