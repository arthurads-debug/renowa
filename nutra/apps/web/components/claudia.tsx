'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { ClaudiaFace as Face, ClaudiaMascot } from '@/components/claudia-mascot';
import { Icon } from '@/components/ui/icons';
import {
  claudiaConfirmAction, claudiaLoadAction, claudiaResetAction, claudiaSendAction, type ClaudiaView,
} from '@/app/(app)/claudia/actions';

const SUGGESTIONS_ACT = [
  'Quais as metas de hoje? Se não tiver nenhuma, crie uma de R$ 1.000 em pedidos agendados',
  'O cliente Fernando devolveu o pedido, a mercadoria já voltou',
  'A cliente Maria sumiu e não pagou, o pedido foi frustrado',
  'Como estão as vendas do mês por vendedora?',
];
const SUGGESTIONS_ASK = [
  'Quais as metas de hoje e quanto já fizemos?',
  'Quanto tem no estoque de cada produto?',
  'Qual a situação do pedido da cliente Maria?',
  'Onde eu vejo os pedidos frustrados?',
];

type Speech = { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void; stop: () => void };
const speechCtor = (): (new () => Speech) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Se a IA escapar alguma marcação (negrito, título, crase), mostra só o texto. */
const plainText = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/`([^`]+)`/g, '$1').replace(/^\s*[-*]\s+/gm, '• ');

export interface ClaudiaTasks { count: number; overdue: number; next: string | null }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** O que a Cláudia tem para avisar: tarefas abertas primeiro, depois notificações não lidas. */
function nudgeFor(tasks: ClaudiaTasks | null, unread: number) {
  if (tasks && tasks.count > 0) return {
    key: `t${tasks.count}-${tasks.overdue}`, href: '/tarefas', badge: tasks.count,
    title: `Você tem ${plural(tasks.count, 'tarefa aberta', 'tarefas abertas')}${tasks.overdue ? `, ${plural(tasks.overdue, 'atrasada', 'atrasadas')}` : ''}.`,
    sub: tasks.next ? `Próxima: ${tasks.next}` : 'Toque para ver.',
  };
  if (unread > 0) return { key: `n${unread}`, href: '/notificacoes', badge: unread, title: `Você tem ${plural(unread, 'notificação nova', 'notificações novas')}.`, sub: 'Toque para ver.' };
  return null;
}

/** Cláudia, assistente da equipe: botão fixo no canto e conversa em painel. */
export function ClaudiaDock({ canSetup, tasks = null, unread = 0 }: { canSetup: boolean; tasks?: ClaudiaTasks | null; unread?: number }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<ClaudiaView | null>(null);
  const [text, setText] = useState('');
  const [busy, start] = useTransition();
  const [listening, setListening] = useState(false);
  const rec = useRef<Speech | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const nudge = nudgeFor(tasks, unread);
  const [seen, setSeen] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [cheer, setCheer] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const peek = !!nudge && !open && ready && seen !== nudge.key;
  // saída suave do aviso (desce e some) antes de tirar da tela
  const dismiss = (k: string) => { setLeaving(true); setTimeout(() => { setSeen(k); setLeaving(false); }, 240); };
  useEffect(() => { const t = setTimeout(() => setReady(true), 1500); return () => clearTimeout(t); }, []);
  // aviso some sozinho depois de um tempo; volta quando aparecer coisa nova
  useEffect(() => { if (!peek || !nudge) return; const k = nudge.key; const t = setTimeout(() => dismiss(k), 15000); return () => clearTimeout(t); }, [peek, nudge?.key]);
  useEffect(() => { if (!cheer) return; const t = setTimeout(() => setCheer(0), 2600); return () => clearTimeout(t); }, [cheer]);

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
  const okCount = (x: ClaudiaView | null) => x?.timeline.filter((t) => t.role === 'action' && t.ok).length ?? 0;
  const confirm = (ok: boolean) => start(async () => {
    const before = okCount(v); const next = await claudiaConfirmAction(ok);
    setV(next); if (okCount(next) > before) setCheer(Date.now());   // deu certo: joinha
  });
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
      {peek && nudge && (
        <div className={`fixed bottom-[76px] right-3 z-40 flex items-end ${leaving ? 'claudia-leave' : ''}`} role="status">
          <div className="claudia-bubble relative mb-14 mr-[-6px] max-w-[236px] rounded-2xl border border-forest-100 bg-white p-3 pr-8 text-xs shadow-[0_18px_44px_-20px_rgba(15,36,29,.45)]">
            <button type="button" onClick={() => dismiss(nudge.key)} aria-label="Dispensar aviso" className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-forest-400 transition hover:bg-forest-50 hover:text-forest-800">×</button>
            <Link href={nudge.href} onClick={() => dismiss(nudge.key)} className="block">
              <p className="text-[13px] font-semibold leading-snug text-forest-900">{nudge.title}</p>
              <p className="mt-0.5 line-clamp-2 text-forest-500">{nudge.sub}</p>
              <p className="mt-2 inline-flex items-center gap-1 font-semibold text-leaf-600">Ver agora <Icon name="arrow" className="h-3 w-3" /></p>
            </Link>
            <span aria-hidden className="absolute -right-[7px] bottom-4 h-3.5 w-3.5 rotate-45 border-r border-t border-forest-100 bg-white" />
          </div>
          <Link href={nudge.href} onClick={() => dismiss(nudge.key)} aria-label={nudge.title} className="block">
            <ClaudiaMascot pose="notificando" height={128} motion="hop" enter alt="Cláudia com um aviso" />
          </Link>
        </div>
      )}

      <button type="button" onClick={() => { setOpen((o) => !o); if (nudge) setSeen(nudge.key); }} aria-expanded={open} aria-label={open ? 'Fechar a Cláudia' : 'Falar com a Cláudia'}
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-[#0F241D] py-2 pl-2 pr-4 text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(15,36,29,.6)] ring-1 ring-lime-300/30 transition hover:ring-lime-300/70">
        <span className="relative block"><Face size={34} live />
          {nudge && !open && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-lime-300 px-1 text-[9px] font-bold text-forest-900 ring-2 ring-[#0F241D]">{nudge.badge > 9 ? '9+' : nudge.badge}</span>}
        </span>
        Cláudia
      </button>

      {open && (
        <section role="dialog" aria-label="Cláudia, assistente" className="fixed inset-x-3 bottom-20 z-40 flex max-h-[75vh] flex-col overflow-hidden rounded-2xl border border-forest-100 bg-white shadow-[0_24px_60px_-20px_rgba(15,36,29,.45)] sm:inset-x-auto sm:right-5 sm:w-[400px]">
          <header className="flex items-center justify-between bg-[#0F241D] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <Face size={36} live />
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
                <div className="flex justify-center pt-1"><ClaudiaMascot pose="saudando" height={124} enter alt="Cláudia acenando" /></div>
                <p className="text-forest-700">{v.canAct
                  ? 'Oi! Sei de tudo o que acontece no Nutra: pedidos, metas, estoque, financeiro, tráfego, equipe… Pergunte ou me peça uma alteração. Antes de mudar qualquer coisa, eu mostro o que vou fazer e espero você confirmar.'
                  : 'Oi! Sei de tudo o que acontece no Nutra: pedidos, metas, estoque, financeiro, equipe… Pergunte que eu consulto e explico. Alterações pela Cláudia só o proprietário ou um administrador pode pedir.'}</p>
                <div className="flex flex-col gap-1.5 pt-1">
                  {(v.canAct ? SUGGESTIONS_ACT : SUGGESTIONS_ASK).map((s) => (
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
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex items-end justify-start gap-2'}>
                {m.role === 'claudia' && <Face size={24} />}
                <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${m.role === 'user' ? 'rounded-br-md bg-[#0F241D] text-white' : 'rounded-bl-md border border-forest-100 bg-white text-forest-800'}`}>{m.role === 'claudia' ? plainText(m.text) : m.text}</p>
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
            {busy && v && (
              <p className="flex items-center gap-2 text-xs text-forest-400">
                <ClaudiaMascot pose="digitando" height={48} motion="type" />Cláudia está trabalhando…
              </p>
            )}
            {v?.error && <p className="text-xs text-amber-700">{v.error}</p>}
            <div ref={end} />
          </div>
          {cheer > 0 && (
            <div key={cheer} className="claudia-cheer pointer-events-none absolute bottom-20 right-4 flex items-center gap-2 rounded-2xl bg-white/95 p-1.5 pr-3 text-xs font-semibold text-forest-800 shadow-lg ring-1 ring-lime-300">
              <ClaudiaMascot pose="aprovando" height={60} motion="cheer" enter />Feito!
            </div>
          )}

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
