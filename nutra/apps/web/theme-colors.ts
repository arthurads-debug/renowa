/**
 * Cores das telas internas por função: t = texto, b = fundo, l = linha (borda/divisória).
 * Cada tom tem o valor claro (igual ao de sempre) e, quando precisa, o do tema escuro. As variáveis saem daqui
 * para o tailwind.config.ts (classes) e para components/ui/theme-css.tsx (valores).
 */
type Shades = Record<string, string>;
const forest: Shades = { 50: '#EEF4F1', 100: '#D6E4DD', 200: '#A9C4B7', 300: '#6F9A86', 400: '#3E6A57', 500: '#28503F', 600: '#1E4034', 700: '#17352B', 800: '#132B24', 900: '#0E211B', 950: '#081510' };
const leaf: Shades = { 50: '#EEF7EF', 100: '#D7EDD9', 200: '#B0DBB5', 300: '#80C288', 400: '#5AAA64', 500: '#44904F', 600: '#377A41', 700: '#2D6236', 800: '#254E2C', 900: '#1C3B22' };
const lime: Shades = { 50: '#F7FDEE', 100: '#EEFBDD', 200: '#DFF8C3', 300: '#CFF5A8', 400: '#B8EC84', 500: '#9EDC5E', 600: '#7CBF3B', 700: '#5E952B' };
const amber: Shades = { 50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24', 500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f', 950: '#451a03' };
const red: Shades = { 50: '#fef2f2', 100: '#fee2e2', 200: '#fecaca', 300: '#fca5a5', 400: '#f87171', 500: '#ef4444', 600: '#dc2626', 700: '#b91c1c', 800: '#991b1b', 900: '#7f1d1d' };
const sky: Shades = { 50: '#f0f9ff', 100: '#e0f2fe', 200: '#bae6fd', 300: '#7dd3fc', 400: '#38bdf8', 500: '#0ea5e9', 600: '#0284c7', 700: '#0369a1', 800: '#075985', 900: '#0c4a6e' };
const brand: Shades = { 50: lime[50]!, 100: lime[200]!, 200: lime[300]!, 500: leaf[500]!, 600: leaf[600]!, 700: leaf[700]!, 800: forest[700]!, 900: forest[900]! };
export const LIGHT: Record<string, Shades> = { forest, leaf, lime, amber, red, sky, brand };

type Role = 't' | 'b' | 'l';
const all = (keys: number[], v: string): Shades => Object.fromEntries(keys.map((k) => [k, v]));
export const DARK: Record<Role, Record<string, Shades>> = {
  t: {
    forest: { 950: '#F1F9EE', 900: '#EEF7EC', 800: '#E0EDE2', 700: '#CBDDD0', 600: '#B5CABD', 500: '#9FB8AB', 400: '#8FAA9C', 300: '#67877A', 200: '#4A6A5C', 100: '#35544A', 50: '#1F3A30' },
    leaf: { ...all([500, 600], '#8AD093'), ...all([700, 800, 900], '#A3DDAA') },
    amber: { ...all([500, 600], '#F2B84B'), ...all([700, 800, 900, 950], '#F6CB78') },
    red: { ...all([500, 600], '#FF8B80'), ...all([700, 800, 900], '#FFA79E') },
    sky: { ...all([500, 600, 700, 800, 900], '#8ACDF3') },
    lime: { ...all([600, 700], '#B8EC84') },
    brand: { 500: '#8AD093', 600: '#8AD093', 700: '#A3DDAA', 800: '#CBDDD0', 900: '#EEF7EC' },
  },
  b: {
    forest: { 50: '#1A3229', 100: '#224135', 200: '#2F5445', 300: '#44705F', 400: '#5C8B76', 500: '#6F9A86', 700: '#28503F', 800: '#28503F', 900: '#2C5B47', 950: '#1E4034' },
    leaf: { 50: '#17351F', 100: '#1E4428', 200: '#29583A' }, lime: { 50: '#1B3320', 100: '#23412A' },
    amber: { 50: '#352A12', 100: '#443516', 200: '#5A4519' }, red: { 50: '#3A1F1D', 100: '#4A2725', 200: '#613230' }, sky: { 50: '#13303E', 100: '#183C4E' }, brand: { 50: '#1B3320' },
  },
  l: {
    forest: { 50: '#1B332A', 100: '#223D32', 200: '#315546', 300: '#3F6A58', 900: '#CFF5A8' },
    leaf: { 100: '#24492F', 200: '#2D5A3A', 300: '#3A7049' }, lime: { 50: '#23412A', 100: '#2A4C31', 200: '#3B6440' },
    amber: { 100: '#4A3A18', 200: '#5F4A1D', 300: '#7C6126' }, red: { 100: '#532C29', 200: '#683532', 300: '#87443F' }, sky: { 100: '#1D4356', 200: '#24526A' }, brand: { 100: '#2A4C31', 200: '#3B6440' },
  },
};

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');
/** Classes: rgb(var(--t-forest-900)) com o valor claro de reserva, para telas fora do app (login, TV, páginas legais). */
export const cssColors = (role: Role) => Object.fromEntries(Object.entries(LIGHT).map(([name, shades]) => [name,
  Object.fromEntries(Object.entries(shades).map(([k, hex]) => [k, `rgb(var(--${role}-${name}-${k}, ${rgb(hex)}) / <alpha-value>)`]))]));

const each = (roles: Role[], value: (r: Role, name: string, shade: string, dark: string) => string) =>
  roles.flatMap((r) => Object.entries(DARK[r]).flatMap(([name, shades]) => Object.entries(shades).map(([k, v]) => `--${r}-${name}-${k}:${value(r, name, k, v)}`))).join(';');
/** Valores do tema escuro. */
export const darkVars = () => each(['t', 'b', 'l'], (_r, _n, _k, v) => rgb(v));
/** Dentro de um fundo limão o texto continua escuro: volta aos valores claros. */
export const lightTextVars = () => each(['t'], (_r, name, k) => rgb(LIGHT[name]![k]!));
