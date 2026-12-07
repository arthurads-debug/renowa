'use client';
import { useState } from 'react';
import { NodeForm, StepIcon } from './node-form';
import { STEP, TYPES, delayText, getRef, insertAt, isTerminal, reachText, removeNode, setRef, summary, updateNode, type Flow, type MediaItem, type Node, type Reach, type Ref } from './model';

interface Props {
  flow: Flow; media: MediaItem[]; readOnly: boolean; problems: Set<string>; reach?: Reach | null;
  onFlow: (f: Flow) => void; onMediaAdded: (m: MediaItem) => void;
}

/** Botão "+" que abre o cardápio de passos. Passos que encerram só aparecem no fim do caminho. */
function AddStep({ flow, at, onFlow, onAdded, compact = false }: { flow: Flow; at: Ref; onFlow: (f: Flow) => void; onAdded: (id: string) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const hasNext = getRef(flow, at) !== null;
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className={compact
          ? 'grid h-7 w-7 place-items-center rounded-full border border-forest-200 bg-white text-forest-500 shadow-sm transition hover:border-leaf-500 hover:text-leaf-700'
          : 'flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-forest-200 py-2.5 text-sm font-semibold text-forest-500 transition hover:border-leaf-500 hover:bg-lime-50 hover:text-forest-900'}>
        <span className="text-base leading-none">+</span>{!compact && 'Adicionar passo'}
      </button>
      {open && (
        <div className="absolute left-1/2 z-20 mt-2 w-72 -translate-x-1/2 rounded-2xl border border-forest-100 bg-white p-1.5 shadow-xl">
          {TYPES.filter((t) => !(hasNext && isTerminal(t))).map((t) => (
            <button key={t} type="button" className="flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left hover:bg-forest-50"
              onClick={() => { const r = insertAt(flow, at, t); onFlow(r.flow); onAdded(r.id); setOpen(false); }}>
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-lime-200 text-forest-900"><StepIcon type={t} /></span>
              <span><span className="block text-sm font-semibold text-forest-900">{STEP[t].label}</span><span className="block text-xs text-forest-400">{STEP[t].hint}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "ou ir para…": liga o fim de um caminho a um passo que já existe (ex.: voltar à pergunta). */
function JumpTo({ flow, media, at, onFlow }: { flow: Flow; media: MediaItem[]; at: Ref; onFlow: (f: Flow) => void }) {
  if (flow.nodes.length < 2) return null;
  return (
    <select className="mt-2 w-full rounded-lg border-0 bg-transparent text-center text-xs text-forest-400 hover:text-forest-700 focus:ring-0" value=""
      onChange={(e) => e.target.value && onFlow(setRef(flow, at, e.target.value))}>
      <option value="">ou ir para um passo que já existe…</option>
      {flow.nodes.map((n) => <option key={n.id} value={n.id}>{STEP[n.type].label}: {summary(n, media).slice(0, 40)}</option>)}
    </select>
  );
}

export function ListView({ flow, media, readOnly, problems, reach, onFlow, onMediaAdded }: Props) {
  const [open, setOpen] = useState<string | null>(flow.start && flow.nodes.length === 1 ? flow.start : null);
  const byId = new Map(flow.nodes.map((n) => [n.id, n] as const));
  const seen = new Set<string>();
  const order = new Map<string, number>();

  const card = (n: Node) => {
    const num = order.size + 1; order.set(n.id, num);
    const isOpen = open === n.id;
    const bad = problems.has(n.id);
    return (
      <div id={`passo-${n.id}`} className={`scroll-mt-24 rounded-2xl border bg-white transition ${isOpen ? 'border-leaf-500 shadow-lg shadow-lime-200/40' : bad ? 'border-red-300' : 'border-forest-100 hover:border-forest-200'}`}>
        <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(isOpen ? null : n.id)} aria-expanded={isOpen}>
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${n.type === 'handoff' ? 'bg-forest-900 text-lime-300' : n.type === 'question' ? 'bg-lime-300 text-forest-900' : 'bg-forest-50 text-forest-700'}`}><StepIcon type={n.type} /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-forest-400">
              {num}. {STEP[n.type].label}
              {'typing' in n && n.typing > 0 && <span className="rounded-full bg-forest-50 px-1.5 py-px normal-case tracking-normal text-forest-500">digitando {n.typing}s</span>}
              {bad && <span className="rounded-full bg-red-50 px-1.5 py-px normal-case tracking-normal text-red-600">falta completar</span>}
              {reachText(reach, n.id) && <span className="ml-auto rounded-full bg-lime-100 px-1.5 py-px normal-case tracking-normal text-forest-700" title={`Últimos ${reach!.days} dias, de ${reach!.started} que entraram no funil`}>{reachText(reach, n.id)}</span>}
            </span>
            <span className={`mt-0.5 block truncate text-sm ${n.type === 'text' || n.type === 'question' ? 'text-forest-900' : 'text-forest-600'}`}>{summary(n, media)}</span>
          </span>
          <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 text-forest-300 transition ${isOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2}><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {isOpen && (
          <div className="border-t border-forest-100 px-4 pb-4 pt-4">
            <NodeForm node={n} flow={flow} media={media} board={false} readOnly={readOnly} onChange={(p) => onFlow(updateNode(flow, n.id, p))} onFlow={onFlow} onMediaAdded={onMediaAdded} />
            {!readOnly && (
              <div className="mt-4 flex justify-end">
                <button type="button" className="text-sm font-semibold text-forest-400 hover:text-red-600" onClick={() => { onFlow(removeNode(flow, n.id)); setOpen(null); }}>Apagar passo</button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const connector = (at: Ref) => (
    <div className="relative flex h-9 justify-center">
      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-forest-200" />
      {!readOnly && <div className="relative z-10 self-center opacity-50 transition hover:opacity-100 focus-within:opacity-100"><AddStep compact flow={flow} at={at} onFlow={onFlow} onAdded={setOpen} /></div>}
    </div>
  );

  /** Caminho a partir de um ponto: passos em sequência; perguntas abrem um caminho por resposta. */
  const chain = (at: Ref): React.ReactNode => {
    const out: React.ReactNode[] = [];
    let ref: Ref = at;
    for (let guard = 0; guard < 100; guard++) {
      const id = getRef(flow, ref);
      if (!id || !byId.has(id)) {
        if (!readOnly) out.push(<div key={`add-${guard}`} className="pt-1"><AddStep flow={flow} at={ref} onFlow={onFlow} onAdded={setOpen} /><JumpTo flow={flow} media={media} at={ref} onFlow={onFlow} /></div>);
        else if (guard === 0) out.push(<p key="empty" className="text-center text-xs text-forest-400">termina aqui</p>);
        break;
      }
      if (seen.has(id)) {
        const n = byId.get(id)!;
        out.push(
          <div key={`jump-${guard}`} className="flex items-center justify-center gap-2 rounded-xl bg-forest-50 py-2 text-xs font-semibold text-forest-600">
            <a href={`#passo-${id}`} onClick={() => setOpen(id)} className="hover:text-forest-900 hover:underline">↪ continua em {order.get(id) ? `${order.get(id)}. ` : ''}{STEP[n.type].label}</a>
            {!readOnly && <button type="button" className="ml-1 text-forest-400 hover:text-red-600" onClick={() => onFlow(setRef(flow, ref, null))} aria-label="Desligar">✕</button>}
          </div>,
        );
        break;
      }
      seen.add(id);
      const n = byId.get(id)!;
      if (guard > 0) out.push(<div key={`c-${id}`}>{connector(ref)}</div>);
      out.push(<div key={id}>{card(n)}</div>);
      if (n.type === 'question') {
        const lanes: { key: string; label: string; ref: Ref }[] = [
          ...n.options.map((o, i) => ({ key: o.id, label: `${i + 1}. ${o.label || 'opção'}`, ref: { kind: 'option', node: n.id, option: o.id } as Ref })),
          ...(n.otherNext !== null ? [{ key: 'other', label: 'Outra resposta', ref: { kind: 'other', node: n.id } as Ref }] : []),
          ...(n.timeout ? [{ key: 'timeout', label: `Sem resposta em ${delayText(n.timeout.amount, n.timeout.unit)}`, ref: { kind: 'timeout', node: n.id } as Ref }] : []),
        ];
        out.push(
          <div key={`lanes-${id}`} className="mt-3 space-y-3 border-l-2 border-lime-300 pl-4 sm:pl-6">
            {lanes.map((l) => (
              <div key={l.key}>
                <p className={`mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${l.key === 'other' || l.key === 'timeout' ? 'bg-forest-50 text-forest-600' : 'bg-lime-200 text-forest-900'}`}>
                  {l.key === 'timeout' ? '⏱' : l.key === 'other' ? '…' : '▸'} {l.key === 'other' || l.key === 'timeout' ? l.label : `Se tocar em “${l.label.replace(/^\d+\. /, '')}”`}
                  {reach && reach.started > 0 && l.key !== 'other' && l.key !== 'timeout' && (() => {
                    const label = n.options.find((o) => o.id === l.key)?.label ?? '';
                    const c = reach.answers[n.id]?.[label] ?? 0;
                    return <span className="font-normal text-forest-600">· {c} escolheram</span>;
                  })()}
                </p>
                {chain(l.ref)}
              </div>
            ))}
          </div>,
        );
        break;
      }
      if (isTerminal(n.type)) break;
      ref = { kind: 'next', node: n.id };
    }
    return <div>{out}</div>;
  };

  const body = chain({ kind: 'start' });                // primeiro monta (marca os passos alcançados), depois conta os soltos
  const loose = flow.nodes.filter((n) => !seen.has(n.id));
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-forest-400">
        <span className="h-2 w-2 rounded-full bg-leaf-500" /> Início do funil
      </div>
      {body}
      {loose.length > 0 && (
        <div className="mt-8 rounded-2xl border border-dashed border-forest-200 p-4">
          <p className="text-sm font-semibold text-forest-800">Passos soltos ({loose.length})</p>
          <p className="text-xs text-forest-400">Nenhum caminho chega até eles. Ligue-os pelo “ir para” ou apague.</p>
          {!readOnly && <button type="button" className="mt-2 text-sm font-semibold text-forest-500 hover:text-red-600"
            onClick={() => onFlow(loose.reduce((f, n) => removeNode(f, n.id), flow))}>Apagar passos soltos</button>}
        </div>
      )}
    </div>
  );
}
