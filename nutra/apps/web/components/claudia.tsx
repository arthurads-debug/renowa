'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ClaudiaFace as Face, ClaudiaMascot } from '@/components/claudia-mascot';
import { Icon } from '@/components/ui/icons';
import {
  claudiaConfirmAction, claudiaLoadAction, claudiaNotificationsAction, claudiaResetAction, claudiaSendAction, ninaFeedAction, ninaSeenAction,
  type ClaudiaNotification, type ClaudiaView, type NinaFeed,
} from '@/app/(app)/claudia/actions';

const SUGGESTIONS_ACT = [
  'Como estão as vendas do mês?',
  'O cliente sumiu e não pagou, o pedido foi frustrado',
  'O cliente devolveu o pedido',
  'Quais minhas tarefas do dia?',
];
const SUGGESTIONS_ASK = [
  'Como estão as vendas do mês?',
  'Quais minhas tarefas do dia?',
  'Quais as metas de hoje?',
  'Qual a situação de um pedido?',
];

type Speech = { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void; stop: () => void };
const speechCtor = (): (new () => Speech) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Se a IA escapar alguma marcação (negrito, título, crase), mostra só o texto. */
const plainText = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/`([^`]+)`/g, '$1').replace(/^\s*[-*]\s+/gm, '• ');

/** "há 5 min", "há 2 h", "ontem"… */
function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ontem' : `há ${d} dias`;
}

export interface ClaudiaTasks { count: number; overdue: number; next: string | null }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Level = 'alert' | 'warn' | 'good' | 'info';
interface Bubble { key: string; href: string | null; title: string; sub: string; level: Level; ttl: number; insight?: boolean }
const DOT: Record<Level, string> = { alert: 'bg-amber-400', warn: 'bg-amber-300', good: 'bg-lime-400', info: 'bg-leaf-500' };
const FEED_EVERY = 10 * 60_000;

/** O que a Nina tem para avisar: tarefas abertas primeiro, depois notificações importantes não lidas (as de rotina ficam na aba). */
function nudgeFor(tasks: ClaudiaTasks | null, unread: number): Bubble | null {
  if (tasks && tasks.count > 0) return {
    key: `t${tasks.count}-${tasks.overdue}`, href: '/tarefas', level: tasks.overdue ? 'alert' : 'warn', ttl: 15000,
    title: `Você tem ${plural(tasks.count, 'tarefa aberta', 'tarefas abertas')}${tasks.overdue ? `, ${plural(tasks.overdue, 'atrasada', 'atrasadas')}` : ''}.`,
    sub: tasks.next ? `Próxima: ${tasks.next}` : 'Toque para ver.',
  };
  if (unread > 0) return { key: `n${unread}`, href: '/notificacoes', level: 'warn', ttl: 15000, title: unread === 1 ? 'Tem 1 aviso importante para você.' : `Tem ${unread} avisos importantes para você.`, sub: 'Toque para ver.' };
  return null;
}

/** Nina, assistente da equipe: botão fixo no canto e conversa em painel. */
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
  // avisos por regra + resumo do dia: a Nina só aparece com novidade (o servidor controla o intervalo de 30 min)
  const [feed, setFeed] = useState<NinaFeed | null>(null);
  const [shown, setShown] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => ninaFeedAction().then((f) => { if (alive) setFeed(f); }).catch(() => undefined);
    const first = setTimeout(load, 2500); const every = setInterval(load, FEED_EVERY);
    return () => { alive = false; clearTimeout(first); clearInterval(every); };
  }, []);
  const popup: Bubble | null = feed?.popup && !shown.includes(feed.popup.key)
    ? { key: feed.popup.key, href: feed.popup.href, title: feed.popup.title, sub: feed.popup.body, level: feed.popup.level, ttl: feed.popup.href ? 20000 : 40000, insight: true }
    : null;
  const bubble: Bubble | null = nudge && seen !== nudge.key ? nudge : popup;
  const [mode, setMode] = useState<'chat' | 'insights'>('chat');
  const openInsights = () => {
    setOpen(true); setMode('insights'); setNotifStep(null);
    const keys = feed?.insights.map((i) => i.key) ?? [];
    if (keys.length) ninaSeenAction(keys).catch(() => undefined);
  };
  const [ready, setReady] = useState(false);
  const [cheer, setCheer] = useState(0);
  const [leaving, setLeaving] = useState(false);
  // notificações na abertura: pergunta → lista (ou nova conversa)
  const [notifStep, setNotifStep] = useState<'ask' | 'list' | null>(null);
  const [notifAnswered, setNotifAnswered] = useState<number | null>(null);
  const [notifs, setNotifs] = useState<ClaudiaNotification[]>([]);
  useEffect(() => { if (open && unread > 0 && notifAnswered !== unread && notifStep === null) setNotifStep('ask'); }, [open, unread, notifAnswered, notifStep]);
  const showNotifs = () => { setNotifAnswered(unread); start(async () => { setNotifs(await claudiaNotificationsAction()); setNotifStep('list'); }); };
  const skipNotifs = () => { setNotifAnswered(unread); setNotifStep(null); start(async () => setV(await claudiaResetAction())); };
  // no Menu, no lançamento de pedido e na conversa o balão cobriria botões; ele espera a próxima tela
  const quiet = /^\/(menu|vendedor\/pedido|pedidos\/novo|atendimentos\/.+)$/.test(usePathname());
  const peek = !!bubble && !open && ready && !quiet;
  // saída suave do aviso (desce e some) antes de tirar da tela
  const dismiss = (b: Bubble) => {
    setLeaving(true);
    setTimeout(() => { if (b.insight) setShown((x) => [...x, b.key]); else setSeen(b.key); setLeaving(false); }, 240);
  };
  useEffect(() => { const t = setTimeout(() => setReady(true), 1500); return () => clearTimeout(t); }, []);
  // aviso da Nina apareceu na tela: fica marcado como visto (não repete; próximo só com novidade e depois de 30 min)
  useEffect(() => { if (peek && bubble?.insight) ninaSeenAction([bubble.key]).catch(() => undefined); }, [peek, bubble?.key]);
  // aviso some sozinho depois de um tempo; volta quando aparecer coisa nova
  useEffect(() => { if (!peek || !bubble) return; const b = bubble; const t = setTimeout(() => dismiss(b), b.ttl); return () => clearTimeout(t); }, [peek, bubble?.key]);
  const late = !!tasks && tasks.overdue > 0;
  const blinking = !!tasks && tasks.count > 0 && !open;
  useEffect(() => { if (!cheer) return; const t = setTimeout(() => setCheer(0), 2600); return () => clearTimeout(t); }, [cheer]);

  useEffect(() => { if (open && !v) start(async () => setV(await claudiaLoadAction())); }, [open, v]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [v, busy, open]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  const send = (t: string) => {
    const msg = t.trim();
    if (!msg || busy) return;
    setText(''); setNotifStep(null); setMode('chat');
    setV((cur) => cur && { ...cur, error: undefined, timeline: [...cur.timeline, { role: 'user', text: msg, at: new Date().toISOString() }] });
    start(async () => setV(await claudiaSendAction(msg)));
  };
  // Outras telas abrem a Nina já com uma pergunta (ex.: cartões do painel do vendedor).
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (typeof t === 'string' && t.trim()) { asked.current = t; setOpen(true); } };
    window.addEventListener('claudia:ask', on);
    return () => window.removeEventListener('claudia:ask', on);
  }, []);
  useEffect(() => { if (open && v && !busy && asked.current) { const t = asked.current; asked.current = null; send(t); } }, [open, v, busy]);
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
      {peek && bubble && (
        <div className={`fixed bottom-[calc(154px+env(safe-area-inset-bottom))] left-3 lg:bottom-6 right-3 z-40 flex items-end justify-end sm:left-auto lg:left-[268px] lg:right-auto ${leaving ? 'claudia-leave' : ''}`} role="status">
          <div className={`claudia-bubble relative min-w-0 rounded-2xl sm:mb-14 sm:mr-[-6px] border border-forest-100 bg-white p-3 pr-8 text-xs shadow-[0_18px_44px_-20px_rgba(15,36,29,.45)] ${bubble.href ? 'sm:max-w-[236px]' : 'sm:max-w-[300px]'} max-w-full`}>
            <button type="button" onClick={() => dismiss(bubble)} aria-label="Dispensar aviso" className="absolute right-1.5 top-1.5 grid h-6 w-6 max-lg:right-0 max-lg:top-0 max-lg:h-9 max-lg:w-9 place-items-center rounded-full text-forest-400 transition hover:bg-forest-50 hover:text-forest-800">×</button>
            {bubble.href ? (
              <Link href={bubble.href} onClick={() => dismiss(bubble)} className="block">
                <p className="flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-forest-900"><span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT[bubble.level]}`} />{bubble.title}</p>
                <p className="mt-0.5 line-clamp-3 text-forest-500">{bubble.sub}</p>
                <p className="mt-2 inline-flex items-center gap-1 font-semibold text-leaf-600">Ver agora <Icon name="arrow" className="h-3 w-3" /></p>
              </Link>
            ) : (
              <button type="button" onClick={() => { dismiss(bubble); openInsights(); }} className="block text-left">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-leaf-600">{bubble.title}</p>
                <p className="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-forest-800">{plainText(bubble.sub)}</p>
                <p className="mt-2 inline-flex items-center gap-1 font-semibold text-leaf-600">Ver todos os avisos <Icon name="arrow" className="h-3 w-3" /></p>
              </button>
            )}
            <span aria-hidden className="absolute -right-[7px] bottom-4 hidden h-3.5 w-3.5 rotate-45 border-r border-t border-forest-100 bg-white sm:block" />
          </div>
          <Link href={bubble.href ?? '#'} onClick={(e) => { if (!bubble.href) { e.preventDefault(); openInsights(); } dismiss(bubble); }} aria-label={bubble.title} className="hidden sm:block">
            <ClaudiaMascot pose={bubble.level === 'good' ? 'aprovando' : 'notificando'} height={128} motion="hop" enter alt="Nina com um aviso" />
          </Link>
        </div>
      )}

      <button type="button" onClick={() => { setOpen((o) => !o); setMode('chat'); if (nudge) setSeen(nudge.key); }} aria-expanded={open}
        aria-label={open ? 'Fechar a Nina' : tasks && tasks.count > 0 ? `Falar com a Nina: ${plural(tasks.count, 'tarefa aberta', 'tarefas abertas')}` : 'Falar com a Nina'}
        className={`fixed bottom-[calc(98px+env(safe-area-inset-bottom))] right-3 z-40 flex items-center gap-2 rounded-full bg-[#0F241D] p-1.5 sm:right-5 sm:py-2 sm:pl-2 sm:pr-4 lg:bottom-[78px] lg:left-3.5 lg:right-auto lg:w-[228px] lg:gap-2.5 lg:rounded-[18px] lg:bg-white/[.09] lg:shadow-none lg:ring-0 lg:hover:bg-white/[.14] text-sm font-semibold text-white shadow-[0_10px_30px_-10px_rgba(15,36,29,.6)] ring-1 ring-lime-300/30 transition hover:ring-lime-300/70 ${blinking ? `nina-alert ${late ? 'is-late' : ''}` : ''}`}>
        <span className="relative block"><Face size={34} live />
          {blinking && <span aria-hidden className={`nina-light absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold text-forest-900 ring-2 ring-[#0F241D] ${late ? 'bg-amber-300' : 'bg-lime-300'}`}>{tasks!.count > 9 ? '9+' : tasks!.count}</span>}
          {!blinking && unread > 0 && !open && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-lime-300 px-1 text-[9px] font-bold text-forest-900 ring-2 ring-[#0F241D]">{unread > 9 ? '9+' : unread}</span>}
        </span>
        <span className="hidden text-left leading-tight sm:inline">Nina<span className="hidden text-[11.5px] font-medium text-[#B9D0C4] lg:block">Pergunte sobre a operação</span></span>
      </button>

      {open && (
        <section role="dialog" aria-label="Nina, assistente" className="fixed inset-x-3 bottom-[calc(154px+env(safe-area-inset-bottom))] z-40 lg:bottom-5 flex max-h-[65vh] lg:max-h-[75vh] flex-col overflow-hidden rounded-2xl border border-forest-100 bg-white shadow-[0_24px_60px_-20px_rgba(15,36,29,.45)] sm:inset-x-auto sm:right-5 sm:w-[400px] lg:left-[270px] lg:right-auto">
          <header className="flex items-center justify-between bg-[#0F241D] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <Face size={36} live />
              <div><p className="text-sm font-bold leading-tight">Nina</p><p className="text-[11px] text-white/55">sua assistente no Nutra</p></div>
            </div>
            <div className="flex items-center gap-1">
              {feed && feed.insights.length + (feed.brief ? 1 : 0) > 0 && (
                <button type="button" onClick={() => (mode === 'insights' ? setMode('chat') : openInsights())} aria-pressed={mode === 'insights'}
                  className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${mode === 'insights' ? 'bg-lime-300 text-forest-900' : 'text-white/70 hover:bg-white/10'}`}>
                  Avisos{feed.insights.length ? ` (${feed.insights.length})` : ''}
                </button>
              )}
              {mode === 'chat' && v && v.timeline.length > 0 && <button type="button" onClick={reset} disabled={busy} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-white/70 transition hover:bg-white/10 disabled:opacity-40">Nova conversa</button>}
              <button type="button" onClick={() => setOpen(false)} aria-label="Fechar" className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition hover:bg-white/10 hover:text-white">×</button>
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-forest-50/40 px-4 py-4 text-sm">
            {mode === 'insights' && feed && (
              <div className="space-y-2">
                {feed.brief && (
                  <div className="rounded-xl border border-lime-200 bg-white p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-leaf-600">Resumo do dia</p>
                    <p className="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-forest-800">{plainText(feed.brief)}</p>
                  </div>
                )}
                {feed.insights.length === 0 && <p className="text-forest-500">Nada pedindo atenção agora.</p>}
                <ul className="space-y-1.5">
                  {feed.insights.map((i) => (
                    <li key={i.key}>
                      <Link href={i.href} onClick={() => setOpen(false)} className="flex gap-2.5 rounded-xl border border-forest-100 bg-white px-3 py-2.5 transition hover:border-lime-300 hover:bg-lime-50/50">
                        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[i.level]}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold leading-snug text-forest-900">{i.title}</span>
                          <span className="block text-xs text-forest-500">{i.body}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {v?.availability === 'ready' && feed.insights.length > 0 && (
                  <button type="button" onClick={() => { setMode('chat'); send('Me ajude com os avisos de agora: o que devo fazer primeiro?'); }}
                    className="w-full rounded-xl bg-[#0F241D] px-3 py-2 text-sm font-semibold text-white transition hover:bg-forest-800">Pedir ajuda à Nina com isso</button>
                )}
                <button type="button" onClick={() => setMode('chat')} className="w-full rounded-xl border border-forest-200 px-3 py-2 text-sm font-semibold text-forest-700 transition hover:bg-forest-50">Voltar à conversa</button>
              </div>
            )}
            {mode === 'chat' && notifStep === 'ask' && (
              <div className="flex flex-col items-center gap-3 py-2 text-center">
                <ClaudiaMascot pose="notificando" height={104} enter alt="" />
                <p className="font-semibold text-forest-900">Você tem {unread === 1 ? 'um aviso importante' : `${unread > 99 ? '99+' : unread} avisos importantes`}. Deseja ver?</p>
                <div className="flex gap-2">
                  <button type="button" onClick={showNotifs} disabled={busy} className="rounded-xl bg-[#0F241D] px-5 py-2 text-sm font-semibold text-white transition hover:bg-forest-800 disabled:opacity-50">Sim</button>
                  <button type="button" onClick={skipNotifs} disabled={busy} className="rounded-xl border border-forest-200 px-5 py-2 text-sm font-semibold text-forest-700 transition hover:bg-forest-50 disabled:opacity-50">Não</button>
                </div>
              </div>
            )}
            {mode === 'chat' && notifStep === 'list' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-forest-500">Avisos importantes</p>
                  <Link href="/notificacoes" onClick={() => setOpen(false)} className="text-xs font-semibold text-leaf-600 hover:underline">Ver todas</Link>
                </div>
                {notifs.length === 0 && <p className="text-forest-500">Nada novo por aqui.</p>}
                <ul className="divide-y divide-forest-100 overflow-hidden rounded-xl border border-forest-100 bg-white">
                  {notifs.map((n) => {
                    const row = (
                      <>
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-lime-400" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-forest-900">{n.title}</span>
                          {n.body && <span className="block line-clamp-2 text-xs text-forest-500">{n.body}</span>}
                        </span>
                        <span className="shrink-0 text-[11px] text-forest-400">{ago(n.at)}</span>
                      </>
                    );
                    return (
                      <li key={n.id}>
                        {n.link
                          ? <Link href={n.link} onClick={() => setOpen(false)} className="flex gap-2.5 px-3 py-2.5 transition hover:bg-forest-50">{row}</Link>
                          : <div className="flex gap-2.5 px-3 py-2.5">{row}</div>}
                      </li>
                    );
                  })}
                </ul>
                <button type="button" onClick={() => setNotifStep(null)} className="w-full rounded-xl border border-forest-200 px-3 py-2 text-sm font-semibold text-forest-700 transition hover:bg-forest-50">Falar com a Nina</button>
              </div>
            )}
            {mode === 'chat' && notifStep === null && <>
            {!v && <p className="text-forest-400">Carregando…</p>}
            {v && v.availability !== 'ready' && (
              <div className="rounded-xl border border-forest-100 bg-white p-3 text-forest-700">
                {v.availability === 'no_key'
                  ? <>A Nina precisa da chave da Anthropic (Claude) no servidor para funcionar.{canSetup ? <> Veja o passo a passo em <Link href="/admin/ia" className="font-semibold text-forest-900 underline">Administração › IA</Link>.</> : ' Peça para a pessoa responsável pelo Nutra configurar.'}</>
                  : <>A IA está desligada nesta organização.{canSetup ? <> Ligue em <Link href="/admin/ia" className="font-semibold text-forest-900 underline">Administração › IA</Link>.</> : ''}</>}
              </div>
            )}
            {v && v.availability === 'ready' && v.timeline.length === 0 && (
              <div className="space-y-2">
                <div className="flex justify-center pt-1"><ClaudiaMascot pose="saudando" height={124} enter alt="Nina acenando" /></div>
                <p className="text-center text-forest-700">Oi, eu sou a Nina, sua assistente pessoal. Pergunte o que quiser.</p>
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
            </>}
            {busy && v && (
              <p className="flex items-center gap-2 text-xs text-forest-400">
                <ClaudiaMascot pose="digitando" height={48} motion="type" />Nina está trabalhando…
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
                placeholder={listening ? 'Ouvindo…' : 'Pergunte ou peça algo…'} aria-label="Mensagem para a Nina"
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
