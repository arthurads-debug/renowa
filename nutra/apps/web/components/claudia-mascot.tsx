'use client';
import { useEffect, useState } from 'react';
import Image, { type StaticImageData } from 'next/image';
import rosto from '@/public/claudia/rosto.webp';
import frente from '@/public/claudia/frente.webp';
import notificando from '@/public/claudia/notificando.webp';
import saudando from '@/public/claudia/saudando.webp';
import digitando from '@/public/claudia/digitando.webp';
import aprovando from '@/public/claudia/aprovando.webp';

/**
 * Mascote da Cláudia (ilustração enviada pelo usuário, recortada sem fundo em public/claudia).
 * Movimento em camadas, como em animação de personagem: corpo (respira, pula, digita),
 * pálpebras (piscar de verdade, por cima dos olhos) e sombra no chão acompanhando o corpo.
 * O roxo fica só na ilustração; a interface em volta segue as cores do Nutra.
 */
type Eye = [cx: number, cy: number, w: number, h: number];   // em % da imagem
const POSES: Record<string, { src: StaticImageData; eyes?: [Eye, Eye]; ground: boolean }> = {
  rosto: { src: rosto, eyes: [[37.6, 51.7, 6.7, 11.5], [66.9, 53.7, 6.7, 11.5]], ground: false },
  frente: { src: frente, eyes: [[38.4, 30.1, 6.3, 6.8], [65.6, 31.4, 6.3, 6.8]], ground: true },
  notificando: { src: notificando, ground: true },   // já está piscando um olho
  saudando: { src: saudando, eyes: [[33, 29.6, 5.7, 6.8], [56, 27.4, 5.1, 6.3]], ground: true },
  digitando: { src: digitando, eyes: [[39.5, 34.4, 5.4, 6.6], [62, 35.1, 4.8, 6.1]], ground: true },
  aprovando: { src: aprovando, ground: true },       // olhos fechados de alegria
};
export type ClaudiaPose = keyof typeof POSES;
export type ClaudiaMotion = 'idle' | 'hop' | 'type' | 'cheer' | 'still';

/** Pisca em intervalos irregulares (às vezes duas vezes seguidas), como gente. */
function useBlink(on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(() => {
        setN((v) => v + 1);
        if (Math.random() < 0.22) t = setTimeout(() => { setN((v) => v + 1); next(); }, 260);
        else next();
      }, 2400 + Math.random() * 3800);
    };
    next();
    return () => clearTimeout(t);
  }, [on]);
  return n;
}

export function ClaudiaMascot({ pose, height, motion = 'idle', enter = false, blink = true, className = '', alt = '' }: {
  pose: ClaudiaPose; height: number; motion?: ClaudiaMotion; enter?: boolean; blink?: boolean; className?: string; alt?: string;
}) {
  const p = POSES[pose]!;
  const n = useBlink(blink && !!p.eyes);
  const width = Math.round((height * p.src.width) / p.src.height);
  return (
    <span className={`claudia-mascot relative inline-block shrink-0 ${enter ? 'claudia-enter' : ''} ${className}`} style={{ width, height }} data-motion={motion}>
      {p.ground && <span aria-hidden className="claudia-shadow" />}
      <span className="claudia-body absolute inset-0">
        <Image src={p.src} alt={alt} fill sizes={`${width * 2}px`} className="object-contain" draggable={false} />
        {p.eyes?.map(([cx, cy, w, h], i) => (
          <span key={`${i}-${n}`} aria-hidden className={`claudia-lid ${n ? 'is-blinking' : ''}`}
            style={{ left: `${cx - w * 0.85}%`, top: `${cy - h * 0.75}%`, width: `${w * 1.7}%`, height: `${h * 1.5}%` }} />
        ))}
      </span>
    </span>
  );
}

/** Rostinho redondo (botão, cabeçalho, mensagens). */
export function ClaudiaFace({ size, live = false }: { size: number; live?: boolean }) {
  return (
    <span className="relative grid shrink-0 place-items-end overflow-hidden rounded-full bg-gradient-to-b from-white to-[#EFEAF8] ring-1 ring-black/5" style={{ width: size, height: size }}>
      <ClaudiaMascot pose="rosto" height={size * 0.92} motion={live ? 'idle' : 'still'} blink={live} className="translate-y-[6%] scale-[1.18]" />
    </span>
  );
}
