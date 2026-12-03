import { MARK_D, MARK_VIEWBOX, WORDMARK_D } from './wordmark-path';

/** As quatro aplicações da folha de marca. */
export type MarkTone = 'forest' | 'leaf' | 'paper' | 'lime';
const TONES: Record<MarkTone, { bg: string; fg: string; ring: string }> = {
  forest: { bg: 'linear-gradient(145deg,#1E4034,#132B24 55%,#0E211B)', fg: '#CFF5A8', ring: 'rgba(207,245,168,.18)' },
  leaf: { bg: 'linear-gradient(145deg,#5AAA64,#44904F 55%,#377A41)', fg: '#CFF5A8', ring: 'rgba(255,255,255,.22)' },
  paper: { bg: '#FFFFFF', fg: '#0B1713', ring: 'rgba(11,23,19,.85)' },
  lime: { bg: 'linear-gradient(145deg,#DFF8C3,#CFF5A8 55%,#B8EC84)', fg: '#132B24', ring: 'rgba(19,43,36,.12)' },
};

/** Ícone: o R da Renowa num quadrado arredondado, nas cores do Nutra. */
export function NutraMark({ tone = 'forest', size = 40, className = '' }: { tone?: MarkTone; size?: number; className?: string }) {
  const t = TONES[tone];
  return (
    <span
      aria-hidden
      className={`relative inline-grid shrink-0 place-items-center overflow-hidden ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.26, background: t.bg, boxShadow: `inset 0 0 0 1px ${t.ring}, 0 1px 0 rgba(255,255,255,.15) inset` }}
    >
      <svg viewBox={MARK_VIEWBOX} width={size * 0.6} height={size * 0.6 * (724 / 1060)}>
        <path fill={t.fg} d={MARK_D} />
      </svg>
    </span>
  );
}

/**
 * Letreiro "Renowa" + selo NUTRA. Igual à logo original: o R da marca é a inicial,
 * seguido do traço "enowa" (assets/brand/renowa-logo.svg). `onDark` para fundo escuro.
 */
export function NutraLogo({ onDark = false, size = 36, className = '' }: { onDark?: boolean; size?: number; className?: string }) {
  const h = size * 0.62;
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`} aria-label="Renowa Nutra" role="img">
      <svg viewBox="0 0 1058 177" height={h} width={h * (1058 / 177)} aria-hidden className="overflow-visible">
        <defs>
          <linearGradient id={onDark ? 'nl-d' : 'nl-l'} x1="0" y1="0" x2="1" y2="1">
            {onDark ? <><stop offset="0" stopColor="#EEFBDD" /><stop offset="1" stopColor="#9EDC5E" /></>
              : <><stop offset="0" stopColor="#5AAA64" /><stop offset="1" stopColor="#1E4034" /></>}
          </linearGradient>
        </defs>
        <path fill={`url(#${onDark ? 'nl-d' : 'nl-l'})`} transform="scale(0.2445)" d={MARK_D} />
        <path fill={onDark ? '#FFFFFF' : '#0B1713'} fillRule="evenodd" d={WORDMARK_D} />
      </svg>
      <span
        className={`rounded-md px-1.5 py-[3px] font-display font-bold uppercase leading-none ${onDark ? 'bg-lime-300 text-forest-900' : 'bg-forest-800 text-lime-300'}`}
        style={{ fontSize: Math.max(9, size * 0.24), letterSpacing: '.18em', fontStretch: '125%' }}
      >
        Nutra
      </span>
    </span>
  );
}
