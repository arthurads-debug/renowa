'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { FlowSnapshot, FlowStage } from '@nutra/domain';
import { Icon } from '@/components/ui/icons';
import { span } from '@/lib/span';
import { BLEED, FlowCells, cellLayout, cellTones } from './flow-cells';
import { Since } from './since';

const int = (v: number) => v.toLocaleString('pt-BR');
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

type S = FlowSnapshot['stages'][FlowStage];
/** Do contato ao dinheiro. */
const STAGES: { key: FlowStage; label: string; sub: (s: S) => string }[] = [
  { key: 'leads', label: 'Chamaram', sub: () => 'hoje' },
  { key: 'in_funnel', label: 'No funil', sub: () => 'agora' },
  { key: 'waiting', label: 'Sem atendimento', sub: (s) => (s.value ? 'terminaram o funil' : 'ninguém esperando') },
  { key: 'attending', label: 'Em atendimento', sub: (s) => (s.extra ? `${int(s.extra)} aguardam resposta` : 'agora') },
  { key: 'confirmed', label: 'Compraram', sub: (s) => (s.cents ? `${brl(s.cents)} hoje` : 'hoje') },
  { key: 'to_ship', label: 'Esperando envio', sub: () => 'agora' },
  { key: 'in_transit', label: 'A caminho', sub: () => 'agora' },
  { key: 'delivered', label: 'Entregues', sub: () => 'hoje' },
  { key: 'received', label: 'Pagos', sub: (s) => (s.cents ? `${brl(s.cents)} hoje` : 'hoje') },
];
const LABEL = { up: 'lf-up', down: 'lf-down', left: 'lf-left', right: 'lf-right' } as const;

/** As células vivas. O desenho é enfeite: nomes, números e links são texto de verdade por cima dele. */
function Cells({ flow, hrefs }: { flow: FlowSnapshot; hrefs: Partial<Record<FlowStage, string>> }) {
  const box = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null); const engine = useRef<FlowCells | null>(null);
  const [w, setW] = useState(0); const values = STAGES.map((s) => flow.stages[s.key].value); const lay = cellLayout(w || 1056, values);
  useEffect(() => {
    const el = box.current!; const e = (engine.current = new FlowCells(canvas.current!, window.matchMedia('(prefers-reduced-motion: reduce)').matches));
    let seen = true; const run = () => (seen && !document.hidden ? e.start() : e.stop()); // parado fora da tela: não gasta bateria
    const ro = new ResizeObserver(([r]) => setW(Math.round(r!.contentRect.width))); ro.observe(el);
    const io = new IntersectionObserver(([r]) => { seen = r!.isIntersecting; run(); }); io.observe(el); document.addEventListener('visibilitychange', run);
    return () => { e.stop(); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', run); engine.current = null; };
  }, []);
  useEffect(() => {
    if (!w) return;
    const vals = STAGES.map((s) => flow.stages[s.key]);
    const nums = vals.map((v) => v.value); const tones = cellTones(nums);
    engine.current?.set(STAGES.map((s, i) => ({ value: nums[i]!, hour: vals[i]!.hour, tone: tones[i]!, hot: s.key === 'waiting' && nums[i]! > 0 })), cellLayout(w, nums));
  }, [flow, w]);
  return (
    <div ref={box} className={`lf-stage ${w ? 'is-ready' : ''}`} style={w ? { height: lay.h } : undefined}
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); if (engine.current && e.pointerType === 'mouse') engine.current.mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; }} onPointerLeave={() => { if (engine.current) engine.current.mouse = null; }}>
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute" style={{ left: -BLEED, top: -BLEED, width: `calc(100% + ${BLEED * 2}px)`, height: `calc(100% + ${BLEED * 2}px)` }} />
      <ol>
        {STAGES.map((s, i) => {
          const d = flow.stages[s.key]; const c = lay.cells[i]!; const hot = s.key === 'waiting' && d.value > 0; const href = hrefs[s.key];
          const over = (on: boolean) => () => { if (engine.current) engine.current.hover = on ? i : -1; };
          const body = (
            <>
              <b className={`lf-num ${d.value ? '' : 'is-off'}`} style={{ fontSize: Math.round(c.r * (d.value > 999 ? .5 : .62)) }}>{int(d.value)}</b>
              <span className={`lf-label ${LABEL[c.label]}`}><b>{s.label}</b><span className={hot ? 'lf-hotnote' : ''}>{s.sub(d)}</span>{d.hour > 0 && <span className="lf-hour">+{int(d.hour)} na última hora</span>}</span>
            </>
          );
          const at = { left: c.x, top: c.y, width: c.r * 2, height: c.r * 2 };
          return <li key={s.key}>{href ? <Link href={href} className="lf-cell" style={at} onMouseEnter={over(true)} onMouseLeave={over(false)} onFocus={over(true)} onBlur={over(false)}>{body}</Link> : <div className="lf-cell" style={at}>{body}</div>}</li>;
        })}
      </ol>
    </div>
  );
}

/** Fluxo ao vivo: onde está cada pessoa e cada pedido agora, com destaque para quem terminou o funil e ninguém atendeu. */
export function LiveFlow({ flow, hrefs, waitingHref }: { flow: FlowSnapshot; hrefs: Partial<Record<FlowStage, string>>; waitingHref: string | null }) {
  const w = flow.stages.waiting; const v = flow.speed; const one = w.value === 1;
  return (
    <section className="lf-hero" aria-labelledby="fluxo-ao-vivo">
      <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="fluxo-ao-vivo" className="flex items-center gap-2.5 text-[22px] font-bold tracking-tight lg:text-[26px]">
          <span aria-hidden className="relative flex h-2.5 w-2.5"><span className="absolute inset-0 animate-ping rounded-full bg-[#B8EC84] opacity-70" /><span className="relative h-2.5 w-2.5 rounded-full bg-[#B8EC84]" /></span>Fluxo ao vivo</h2>
        <p className="fn-sub text-[13px]">Cada ponto é uma pessoa ou um pedido. Quanto mais gente, mais aceso o verde.</p>
      </div>
      <div className="max-sm:order-2"><Cells flow={flow} hrefs={hrefs} /></div>
      <div className={`relative grid gap-3 max-sm:order-1 max-sm:mt-4 ${v.finished ? 'xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]' : ''}`}>
        {w.value > 0 ? (
          <div className="lf-wait">
            <div className="min-w-0">
              <p className="text-[17px] font-bold leading-snug">{int(w.value)} {one ? 'pessoa terminou' : 'pessoas terminaram'} o funil e ninguém atendeu</p>
              {flow.oldest && <p className="mt-0.5 text-[13.5px]">{one ? 'Espera' : 'A mais antiga espera'} há <b><Since at={flow.oldest} now={flow.generatedAt} live /></b>{w.extra > 0 && ` · ${int(w.extra)} já ${w.extra === 1 ? 'escreveu' : 'escreveram'} de novo`}</p>}
            </div>
            {waitingHref && <Link href={waitingHref} className="lf-btn">Ver quem espera <Icon name="arrow" /></Link>}
          </div>
        ) : (
          <div className="lf-ok"><Icon name="check" className="h-5 w-5 shrink-0" /><p><b>Tudo atendido.</b> Ninguém que terminou o funil está esperando.</p></div>
        )}
        {v.finished > 0 && (
          <dl className="lf-speed">
            <div><dt>Atendidos hoje</dt><dd>{int(v.attended)} <small>de {int(v.finished)}</small></dd></div>
            <div><dt>Espera típica</dt><dd>{v.median === null ? '—' : span(v.median)}</dd></div>
            <div><dt>Em até 1 min</dt><dd className={v.onTime < v.finished ? '!text-[#FFA48E]' : ''}>{int(v.onTime)} <small>de {int(v.finished)}</small></dd></div>
          </dl>
        )}
      </div>
    </section>
  );
}
