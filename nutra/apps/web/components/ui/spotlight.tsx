'use client';
/** Cartão com luz que segue o cursor e leve inclinação 3D. Puramente visual. */
import { useRef } from 'react';

export function Spotlight({ children, className = '', tilt = true, style }: { children: React.ReactNode; className?: string; tilt?: boolean; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--mx', `${x * 100}%`);
    el.style.setProperty('--my', `${y * 100}%`);
    if (tilt && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      el.style.transform = `perspective(900px) rotateX(${(0.5 - y) * 5}deg) rotateY(${(x - 0.5) * 6}deg) translateZ(0)`;
  };
  const onLeave = () => { if (ref.current) ref.current.style.transform = ''; };
  return (
    <div ref={ref} onPointerMove={onMove} onPointerLeave={onLeave} style={style}
      className={`spotlight transition-transform duration-300 ease-out will-change-transform ${className}`}>
      {children}
    </div>
  );
}
