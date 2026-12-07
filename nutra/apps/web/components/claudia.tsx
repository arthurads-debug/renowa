'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/ui/icons';
import {
  claudiaConfirmAction, claudiaLoadAction, claudiaResetAction, claudiaSendAction, type ClaudiaView,
} from '@/app/(app)/claudia/actions';

const SUGGESTIONS = [
  'O cliente Fernando devolveu o pedido, a mercadoria já voltou',
  'A cliente Maria sumiu e não pagou, o pedido foi frustrado',
  'Quanto tem no estoque de cada produto?',
];

type Speech = { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void; stop: () => void };
const speechCtor = (): (new () => Speech) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Cláudia, assistente da equipe: botão fixo no canto e conversa em painel. */
export function ClaudiaDock({ canSetup }: { canSetup: boolean }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<ClaudiaView | null>(null);
  const [text, setText] = useState('');
  const [busy, start] = useTransition();
  const [listening, setListening] = useState(false);
  const rec = useRef<Speech | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { if (open && !v) start(async () => setV(await claudiaLoadAction())); }, [open, v]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [v, busy, open]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  const send = (t: string) => {
    const msg = t.trim();
    if (!msg || busy) return;
    setText('');
    setV((cur) => cur && { ...cur, error: undefined, timeline: [...cur.timeline, { role: 'user', text: msg, at: new Date().toISOString() }] });
    start(async () => setV(await claudiaSendAction(msg)));
  };
  const confirm = (ok: boolean) => start(async () => setV(await claudiaConfirmAction(ok)));
  const reset = () => start(async () => setV(await claudiaResetAction()));

  const Ctor = typeof window !== 'undefined' ? speechCtor() : null;
  const listen = () => {
    if (!Ctor) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new Ctor(); r.lang = 'pt-BR'; r.interimResults = false;
    r.onresult = (e) => setText((cur) => `${cur ? `${cur} ` : ''}${e.results[0]?.[0]?.transcript ?? ''}`.trim());
    r.onend = () => setListening(false);
    rec.current = r; setListening(true); r.start();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? 'Fechar a Cláudia' : 'Falar com a Cláudia'}
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-[#0F241D] py-2.5 pl-2.5 pr-4 text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(15,36,29,.6)] ring-1 ring-lime-300/30 transition hover:ring-lime-300/70">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-lime-300 text-forest-900"><Icon name="spark" className="h-4 w-4" /></span>
        Cláudia
      </button>

      {open && (
        <section role="dialog" aria-label="Cláudia, assistente" className="fixed inset-x-3 bottom-20 z-40 flex max-h-[75vh] flex-col overflow-hidden rounded-2xl border border-forest-100 bg-white shadow-[0_24px_60px_-20px_rgba(15,36,29,.45)] sm:inset-x-auto sm:right-5 sm:w-[400px]">
          <header className="flex items-center justify-between bg-[#0F241D] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-lime-300 text-forest-900"><Icon name="spark" className="h-4 w-4" /></span>
              <div><p className="text-sm font-bold leading-tight">Cláudia</p><p className="text-[11px] text-white/55">sua assistente no Nutra</p></div>
            </div>
            <div className="flex items-center gap-1">
              {v && v.timeline.length > 0 && <button type="button" onClick={reset} disabled={busy} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-white/70 transition hover:bg-white/10 disabled:opacity-40">Nova conversa</button>}
              <button type="button" onClick={() => setOpen(false)} aria-label="Fechar" className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition hover:bg-white/10 hover:text-white">×</button>
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-forest-50/40 px-4 py-4 text-sm">
            {!v && <p className="text-forest-400">Carregando…</p>}
            {v && v.availability !== 'ready' && (
              <div className="rounded-xl border border-forest-100 bg-white p-3 text-forest-700">
                {v.availability === 'no_key'
                  ? <>A Cláudia precisa da chave da Anthropic (Claude) no servidor para funcionar.{canSetup ? <> Veja o passo a passo em <Link href="/admin/ia" className="font-semibold text-forest-900 underline">Administração › IA</Link>.</> : ' Peça para a pessoa responsável pelo Nutra configurar.'}</>
                  : <>A IA está desligada nesta organização.{canSetup ? <> Ligue em <Link href="/admin/ia" className="font-semibold text-forest-900 underline">Administração › IA</Link>.</> : ''}</>}
              </div>
            )}
            {v && v.availability === 'ready' && v.timeline.length === 0 && (
              <div className="space-y-2">
                <p className="text-forest-700">Oi! Me conte o que aconteceu com um pedido, cliente ou produto que eu atualizo o Nutra para você. Antes de mudar qualquer coisa, eu mostro o que vou fazer e espero você confirmar.</p>
                <div className="flex flex-col gap-1.5 pt-1">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => setText(s)} className="rounded-xl border border-forest-100 bg-white px-3 py-2 text-left text-xs text-forest-700 transition hover:border-lime-300 hover:bg-lime-50">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {v?.timeline.map((m, i) => m.role === 'action' ? (
              <p key={i} className={`flex items-start gap-1.5 rounded-xl px-3 py-2 text-xs ${m.ok ? 'bg-lime-100/70 text-forest-800' : 'bg-forest-100/60 text-forest-600'}`}>
                {m.ok && <Icon name="check" className="mt-px h-3.5 w-3.5 shrink-0" />}{m.text}
              </p>
            ) : (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${m.role === 'user' ? 'rounded-br-md bg-[#0F241D] text-white' : 'rounded-bl-md border border-forest-100 bg-white text-forest-800'}`}>{m.text}</p>
              </div>
            ))}
            {v?.pending && v.pending.length > 0 && (
              <div className="rounded-2xl border border-lime-300 bg-white p-3">
                <p className="text-xs font-semibold text-forest-500">Confirma estas alterações?</p>
                <ul className="mt-2 space-y-1.5 text-[13px] text-forest-900">
                  {v.pending.map((p, i) => <li key={i} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-lime-400" />{p}</li>)}
                </ul>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => confirm(true)} disabled={busy} className="flex-1 rounded-xl bg-[#0F241D] px-3 py-2 text-sm font-semibold text-white transition hover:bg-forest-800 disabled:opacity-50">Confirmar</button>
                  <button type="button" onClick={() => confirm(false)} disabled={busy} className="rounded-xl border border-forest-200 px-3 py-2 text-sm font-semibold text-forest-700 transition hover:bg-forest-50 disabled:opacity-50">Cancelar</button>
                </div>
              </div>
            )}
            {busy && v && <p className="text-xs text-forest-400">Cláudia está trabalhando…</p>}
            {v?.error && <p className="text-xs text-amber-700">{v.error}</p>}
            <div ref={end} />
          </div>

          {v?.availability === 'ready' && (
            <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex items-end gap-2 border-t border-forest-100 bg-white p-3">
              <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }}
                placeholder={listening ? 'Ouvindo…' : 'Ex.: o cliente Fernando devolveu o pedido'} aria-label="Mensagem para a Cláudia"
                className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-forest-200 px-3 py-2 text-sm focus:border-lime-400 focus:outline-none" />
              {Ctor && (
                <button type="button" onClick={listen} aria-label={listening ? 'Parar de ouvir' : 'Falar'} title="Falar"
                  className={`grid h-10 w-10 place-items-center rounded-xl border text-sm transition ${listening ? 'border-lime-400 bg-lime-100 text-forest-900' : 'border-forest-200 text-forest-600 hover:bg-forest-50'}`}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" className="h-4 w-4" aria-hidden><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
                </button>
              )}
              <button type="submit" disabled={busy || !text.trim()} aria-label="Enviar" className="grid h-10 w-10 place-items-center rounded-xl bg-lime-300 text-forest-900 transition hover:bg-lime-200 disabled:opacity-40"><Icon name="arrow" /></button>
            </form>
          )}
        </section>
      )}
    </>
  );
}
