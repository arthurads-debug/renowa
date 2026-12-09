'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { flows } from '@nutra/automation-engine';
import type { FlowGraph, FlowSettings } from '@nutra/validation';
import { simActAction, simStartAction } from '@/app/(app)/automacoes/fluxos/actions';
import { FastForward, Play, RotateCcw } from './icons';

type SimState = flows.SimState;
const STATUS: Record<string, string> = {
  active: 'Rodando', waiting_reply: 'Esperando resposta', waiting_event: 'Esperando evento', waiting_time: 'Esperando o tempo', paused: 'Pausado',
  completed: 'Concluído', transferred: 'Transferido para a equipe', failed: 'Falhou', cancelled: 'Cancelado', expired: 'Expirou',
};
const sm = 'input !rounded-lg !px-2.5 !py-1.5 !text-[13px]';
const waitEvents = (st: SimState): string[] => { const w = (st.session.wait as { event?: string | string[] } | null)?.event; return (Array.isArray(w) ? w : w ? [w] : []).slice(0, 4); };
const hhmm = (ms: number) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Belem' }).format(new Date(ms));

export function Simulator({ getGraph, settings, onTrail, nodeName }: {
  getGraph: () => FlowGraph; settings: FlowSettings; onTrail: (path: string[], current: string | null) => void; nodeName: (id: string) => string;
}) {
  const [st, setSt] = useState<SimState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [text, setText] = useState('oi');
  const [reply, setReply] = useState('');
  const [triggerId, setTriggerId] = useState('');
  const [contact, setContact] = useState({ name: 'Cliente teste', tags: '', windowOpen: true, orderNumber: '', orderLogistics: '' });
  const [fail, setFail] = useState<string[]>([]);
  const [tab, setTab] = useState<'conversa' | 'passos' | 'variaveis'>('conversa');
  const bottom = useRef<HTMLDivElement>(null);
  const triggers = getGraph().nodes.filter((n) => n.type.startsWith('trigger.'));

  useEffect(() => { onTrail(st?.path ?? [], st?.session.node ?? null); }, [st, onTrail]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [st?.transcript.length]);

  const run = (p: Promise<{ ok: true; state: SimState } | { ok: false; message: string }>) => start(async () => {
    const r = await p;
    if (r.ok) { setSt(r.state); setErr(null); } else setErr(r.message);
  });
  const begin = () => run(simStartAction({
    graph: getGraph(), settings, triggerId: triggerId || undefined, text, forceFail: fail,
    contact: { name: contact.name, tags: contact.tags.split(',').map((t) => t.trim()).filter(Boolean), windowOpen: contact.windowOpen, orderNumber: contact.orderNumber, orderLogistics: contact.orderLogistics },
  }));
  const act = (action: flows.SimAction) => st && run(simActAction({ graph: getGraph(), settings, state: st, action }));
  const send = (t: string) => { if (!t.trim()) return; act({ type: 'reply', text: t.trim() }); setReply(''); };
  const live = st && ['active', 'waiting_reply', 'waiting_event', 'waiting_time', 'paused'].includes(st.session.status);
  const lastOptions = st?.transcript.filter((b) => b.from === 'bot').at(-1)?.options ?? [];

  if (!st) return (
    <div className="grid gap-3">
      <p className="text-[12.5px] leading-snug text-forest-500">Roda o rascunho no mesmo motor da produção, com WhatsApp, IA e integrações de teste: nada é enviado e nada é gravado. O relógio é virtual.</p>
      {triggers.length > 1 && <label className="grid gap-1"><span className="text-[12px] font-semibold text-forest-700">Gatilho</span>
        <select className={sm} value={triggerId} onChange={(e) => setTriggerId(e.target.value)}>{triggers.map((t) => <option key={t.id} value={t.id}>{nodeName(t.id)}</option>)}</select></label>}
      <label className="grid gap-1"><span className="text-[12px] font-semibold text-forest-700">Primeira mensagem do contato</span><input className={sm} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <details className="rounded-xl border border-forest-100 p-2.5 text-[12.5px]">
        <summary className="cursor-pointer font-semibold text-forest-700">Contato de teste e falhas forçadas</summary>
        <div className="mt-2 grid gap-2">
          <input className={sm} value={contact.name} placeholder="Nome" onChange={(e) => setContact({ ...contact, name: e.target.value })} />
          <input className={sm} value={contact.tags} placeholder="Etiquetas (vírgula)" onChange={(e) => setContact({ ...contact, tags: e.target.value })} />
          <input className={sm} value={contact.orderNumber} placeholder="Número do pedido (opcional)" onChange={(e) => setContact({ ...contact, orderNumber: e.target.value })} />
          <input className={sm} value={contact.orderLogistics} placeholder="Situação da entrega (ex.: in_transit)" onChange={(e) => setContact({ ...contact, orderLogistics: e.target.value })} />
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-leaf-600" checked={contact.windowOpen} onChange={(e) => setContact({ ...contact, windowOpen: e.target.checked })} /> Janela de 24 h aberta</label>
          <span className="font-semibold text-forest-700">Fazer estes blocos falharem</span>
          <div className="flex max-h-32 flex-wrap gap-1 overflow-auto">{getGraph().nodes.filter((n) => !n.type.startsWith('trigger.')).map((n) => (
            <button key={n.id} type="button" onClick={() => setFail(fail.includes(n.id) ? fail.filter((x) => x !== n.id) : [...fail, n.id])}
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${fail.includes(n.id) ? 'bg-red-600 text-white' : 'bg-forest-50 text-forest-500'}`}>{nodeName(n.id)}</button>))}</div>
        </div>
      </details>
      <button type="button" className="btn" disabled={pending} onClick={begin}><Play size={15} /> {pending ? 'Iniciando…' : 'Iniciar teste'}</button>
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{err}</p>}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className={`badge ${live ? 'bg-leaf-50 text-leaf-700' : st.session.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-forest-50 text-forest-600'}`}>{STATUS[st.session.status] ?? st.session.status}</span>
        <span className="text-forest-400">{hhmm(st.clock)}</span>
        <button type="button" className="inline-flex items-center gap-1 font-semibold text-forest-500 hover:text-forest-900" onClick={() => { setSt(null); setErr(null); }}><RotateCcw size={13} /> Reiniciar</button>
      </div>
      <div className="flex gap-1">{(['conversa', 'passos', 'variaveis'] as const).map((t) => <button key={t} type="button" aria-current={tab === t ? 'page' : undefined} className="tab !px-2 !py-1 !text-xs" onClick={() => setTab(t)}>{t === 'variaveis' ? 'Variáveis' : t[0]!.toUpperCase() + t.slice(1)}</button>)}</div>
      <div className="nowheel min-h-0 flex-1 overflow-auto rounded-xl bg-forest-50/60 p-2.5">
        {tab === 'conversa' && <div className="grid gap-1.5">
          {st.transcript.map((b, i) => (
            <div key={i} className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[12.5px] ${b.from === 'contact' ? 'justify-self-end bg-leaf-600 text-white' : b.from === 'system' ? 'justify-self-center bg-transparent text-center text-[11.5px] italic text-forest-400' : 'justify-self-start bg-white text-forest-900 shadow-sm'}`}>
              {b.text}
              {b.options && b.options.length > 0 && <div className="mt-1.5 grid gap-1">{b.options.map((o) => <span key={o} className="rounded-lg border border-forest-100 px-2 py-1 text-center text-[12px] font-semibold text-leaf-700">{o}</span>)}</div>}
            </div>))}
          <div ref={bottom} />
        </div>}
        {tab === 'passos' && <ol className="grid gap-1 text-[12px]">{st.steps.map((s, i) => (
          <li key={i} className="rounded-lg bg-white px-2 py-1.5">
            <div className="flex justify-between gap-2"><span className="font-semibold text-forest-800">{nodeName(s.nodeId)}</span><span className={s.status === 'error' ? 'text-red-600' : 'text-forest-400'}>{s.status}{s.port ? ` → ${s.port}` : ''}</span></div>
            {s.error && <p className="text-red-600">{s.error}</p>}
          </li>))}</ol>}
        {tab === 'variaveis' && <pre className="whitespace-pre-wrap break-all text-[11.5px] text-forest-700">{JSON.stringify({ vars: st.session.vars, blocos: st.session.outputs }, null, 2)}</pre>}
      </div>
      {st.session.detail && <p className="text-[12px] text-forest-500">{st.session.detail}</p>}
      {st.session.error && <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[12px] text-red-700">{st.session.error}</p>}
      {err && <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[12px] text-red-700">{err}</p>}
      {live && <>
        {lastOptions.length > 0 && st.session.status === 'waiting_reply' && <div className="flex flex-wrap gap-1">{lastOptions.map((o) => <button key={o} type="button" disabled={pending} onClick={() => send(o)} className="rounded-lg border border-leaf-200 bg-white px-2 py-1 text-[12px] font-semibold text-leaf-700 hover:bg-leaf-50">{o}</button>)}</div>}
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); send(reply); }}>
          <input className={sm} value={reply} placeholder="Responder como o contato…" onChange={(e) => setReply(e.target.value)} />
          <button className="btn !px-3 !py-1.5" disabled={pending || !reply.trim()}>Enviar</button>
        </form>
        <div className="flex flex-wrap gap-1.5 text-[12px]">
          {[['+5 min', 300_000], ['+1 h', 3_600_000], ['+24 h', 86_400_000]].map(([l, ms]) => (
            <button key={l} type="button" disabled={pending} onClick={() => act({ type: 'advance', ms: ms as number })} className="inline-flex items-center gap-1 rounded-lg bg-forest-50 px-2 py-1 font-semibold text-forest-600 hover:bg-forest-100"><FastForward size={12} /> {l}</button>))}
          {st.session.status === 'waiting_event' && waitEvents(st).map((ev) => <button key={ev} type="button" disabled={pending} onClick={() => act({ type: 'event', event: ev })} className="rounded-lg bg-lime-100 px-2 py-1 font-semibold text-forest-800 hover:bg-lime-200">Simular {ev}</button>)}
          {st.session.status === 'paused' && <button type="button" disabled={pending} onClick={() => act({ type: 'resume' })} className="rounded-lg bg-forest-50 px-2 py-1 font-semibold text-forest-600 hover:bg-forest-100">Retomar</button>}
        </div>
      </>}
    </div>
  );
}
