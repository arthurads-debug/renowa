import type { Config } from 'tailwindcss';
import { cssColors } from './theme-colors';

/**
 * Renowa Nutra — paleta tirada da folha de marca:
 *  forest (verde-floresta profundo), leaf (verde médio), lime (verde-lima claro).
 *  `brand` é mantido como apelido da escala verde para as telas já existentes.
 */
const forest = { 50: '#EEF4F1', 100: '#D6E4DD', 200: '#A9C4B7', 300: '#6F9A86', 400: '#3E6A57', 500: '#28503F', 600: '#1E4034', 700: '#17352B', 800: '#132B24', 900: '#0E211B', 950: '#081510' };
const leaf = { 50: '#EEF7EF', 100: '#D7EDD9', 200: '#B0DBB5', 300: '#80C288', 400: '#5AAA64', 500: '#44904F', 600: '#377A41', 700: '#2D6236', 800: '#254E2C', 900: '#1C3B22' };
const lime = { 50: '#F7FDEE', 100: '#EEFBDD', 200: '#DFF8C3', 300: '#CFF5A8', 400: '#B8EC84', 500: '#9EDC5E', 600: '#7CBF3B', 700: '#5E952B' };

export default {
  content: ['./app/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        forest, leaf, lime,
        brand: { 50: lime[50], 100: lime[200], 200: lime[300], 500: leaf[500], 600: leaf[600], 700: leaf[700], 800: forest[700], 900: forest[900] },
        ink: '#0B1713',
        paper: '#F5F9F2',
      },
      // texto, fundo e borda usam variáveis: o tema escuro (globals.css) troca só os valores
      textColor: cssColors('t'), backgroundColor: cssColors('b'), borderColor: cssColors('l'), divideColor: cssColors('l'),
      fontFamily: {
        sans: ['var(--font-archivo)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['var(--font-archivo)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(207,245,168,.25), 0 10px 40px -10px rgba(158,220,94,.45)',
        soft: '0 1px 0 rgba(255,255,255,.7) inset, 0 1px 2px rgba(14,33,27,.06), 0 12px 32px -16px rgba(14,33,27,.25)',
        lift: '0 1px 0 rgba(255,255,255,.7) inset, 0 2px 4px rgba(14,33,27,.06), 0 24px 48px -20px rgba(14,33,27,.35)',
      },
      keyframes: {
        rise: { '0%': { opacity: '0', transform: 'translateY(14px) scale(.985)', filter: 'blur(6px)' }, '100%': { opacity: '1', transform: 'none', filter: 'none' } },
        aurora: { '0%,100%': { transform: 'translate3d(0,0,0) rotate(0deg) scale(1)' }, '33%': { transform: 'translate3d(6%,-4%,0) rotate(25deg) scale(1.1)' }, '66%': { transform: 'translate3d(-5%,5%,0) rotate(-20deg) scale(.95)' } },
        shimmer: { '0%': { backgroundPosition: '-200% 0' }, '100%': { backgroundPosition: '200% 0' } },
        pulseRing: { '0%': { transform: 'scale(.8)', opacity: '.7' }, '100%': { transform: 'scale(2.4)', opacity: '0' } },
        floaty: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-6px)' } },
        spinSlow: { to: { transform: 'rotate(360deg)' } },
        grow: { from: { transform: 'scaleX(0)' }, to: { transform: 'scaleX(1)' } },
        barUp: { from: { transform: 'scaleY(0)' }, to: { transform: 'scaleY(1)' } },
      },
      animation: {
        rise: 'rise .8s cubic-bezier(.16,1,.3,1) both',
        aurora: 'aurora 22s ease-in-out infinite',
        shimmer: 'shimmer 6s linear infinite',
        pulseRing: 'pulseRing 2s cubic-bezier(.16,1,.3,1) infinite',
        floaty: 'floaty 6s ease-in-out infinite',
        spinSlow: 'spinSlow 40s linear infinite',
        grow: 'grow 1.2s cubic-bezier(.16,1,.3,1) both',
        barUp: 'barUp .9s cubic-bezier(.16,1,.3,1) both',
      },
    },
  },
  plugins: [],
} satisfies Config;
