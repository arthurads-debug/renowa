'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ActionForm } from '@/components/ui/action-form';
import { deleteFunnelAction, saveFunnelAction, setFunnelEnabledAction } from '@/app/(app)/automacoes/actions';
import { TRIGGER_LABEL } from '@/app/(app)/automacoes/funis/labels';
import { BoardView } from './board-view';
import { ListView } from './list-view';
import { layout, needsLayout, problems as findProblems, warnings as findWarnings, type Flow, type MediaItem, type Reach } from './model';

type Trigger = keyof typeof TRIGGER_LABEL;
interface FunnelData {
  id: string; name: string; trigger: Trigger; keywords: string[]; campaignIds: string[]; adIds: string[]; flow: Flow; enabled: boolean;
  stats: { entered: number; active: number; handedOff: number; done: number; failed: number };
}
interface RunData { id: string; conversationId: string; contact: string; status: string; node: string | null; detail: string | null; updatedAt: string }

const TRIGGER_HELP: Record<Trigger, string> = {
  new_conversation: 'Começa quando alguém chama no WhatsApp pela primeira vez.',
  ad: 'Começa quando a primeira mensagem vem de um anúncio (clique para o WhatsApp). Escolha campanhas ou criativos — ou deixe tudo desmarcado para qualquer anúncio.',
  keyword: 'Começa quando o cliente escreve uma destas palavras (em qualquer parte da mensagem), se não estiver em outro funil.',
  manual: 'A atendente coloca o contato no funil pela tela da conversa.',
};
const RUN: Record<string, string> = {
  running: 'Enviando', waiting_reply: 'Esperando resposta', waiting_time: 'Em espera', handed_off: 'Com a atendente', done: 'Concluiu', stopped: 'Parado', failed: 'Falhou',
};

export function FunnelEditor({ funnel, media: initialMedia, campaigns, ads, runs, canManage, reach }: {
  funnel: FunnelData; media: MediaItem[]; campaigns: { id: string; name: string }[]; ads: { adId: string; name: string; campaign: string }[]; runs: RunData[]; canManage: boolean; reach?: Reach | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(funnel.name);
  const [trigger, setTrigger] = useState<Trigger>(funnel.trigger);
  const [keywords, setKeywords] = useState(funnel.keywords.join(', '));
  const [campaignIds, setCampaignIds] = useState(funnel.campaignIds);
  const [adIds, setAdIds] = useState(funnel.adIds);
  const [flow, setFlowState] = useState<Flow>(() => (needsLayout(funnel.flow) ? layout(funnel.flow) : funnel.flow));
  const [media, setMedia] = useState(initialMedia);
  const [view, setView] = useState<'lista' | 'quadro'>('quadro');
  // Desfazer/refazer: mudanças seguidas em menos de 0,6 s (arrastar uma caixa, digitar) contam como uma só
  const hist = useRef<{ past: Flow[]; future: Flow[]; at: number }>({ past: [], future: [], at: 0 });
  const [, bump] = useState(0);
  const cur = useRef(flow); cur.current = flow;
  const setFlow = useCallback((f: Flow) => {
    if (f === cur.current) return;
    const h = hist.current; const t = Date.now();
    if (t - h.at > 600) h.past = [...h.past.slice(-49), cur.current];
    h.at = t; h.future = [];
    cur.current = f; setFlowState(f); bump((x) => x + 1);
  }, []);
  const undo = useCallback(() => {
    const h = hist.current; const prev = h.past.pop();
    if (!prev) return;
    h.future = [cur.current, ...h.future]; h.at = 0;
    cur.current = prev; setFlowState(prev); bump((x) => x + 1);
  }, []);
  const redo = useCallback(() => {
    const h = hist.current; const nx = h.future.shift();
    if (!nx) return;
    h.past = [...h.past, cur.current]; h.at = 0;
    cur.current = nx; setFlowState(nx); bump((x) => x + 1);
  }, []);
  useEffect(() => {
    if (!canManage) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable]')) return;   // nos campos vale o desfazer do próprio campo
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canManage, undo, redo]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [enabled, setEnabled] = useState(funnel.enabled);
  const [pending, start] = useTransition();
  const readOnly = !canManage;

  const payload = useMemo(() => ({ funnelId: funnel.id, name, trigger, keywords, campaignIds, adIds, flow }), [funnel.id, name, trigger, keywords, campaignIds, adIds, flow]);
  const [saved, setSaved] = useState(() => JSON.stringify(payload));
  const dirty = JSON.stringify(payload) !== saved;
  const probs = useMemo(() => findProblems(flow), [flow]);
  const warns = useMemo(() => findWarnings(flow), [flow]);
  const badNodes = useMemo(() => new Set(probs.map((p) => p.node).filter((x): x is string => !!x)), [probs]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const save = () => new Promise<boolean>((resolve) => start(async () => {
    const r = await saveFunnelAction(payload);
    setMsg(r ? { ok: r.ok, text: r.message } : null);
    if (r?.ok) { setSaved(JSON.stringify(payload)); router.refresh(); }
    resolve(!!r?.ok);
  }));
  const toggle = () => start(async () => {
    if (dirty && !(await save())) return;
    const r = await setFunnelEnabledAction(funnel.id, !enabled);
    setMsg(r ? { ok: r.ok, text: r.message } : null);
    if (r?.ok) { setEnabled(!enabled); router.refresh(); }
  });

  const adsByCampaign = useMemo(() => {
    const m = new Map<string, { adId: string; name: string }[]>();
    const seen = new Set<string>();
    for (const a of ads) { if (seen.has(a.adId)) continue; seen.add(a.adId); m.set(a.campaign, [...(m.get(a.campaign) ?? []), a]); }
    return [...m.entries()];
  }, [ads]);

  return (
    <div className="space-y-5">
      {/* Cabeçalho: nome, ligado/desligado e salvar */}
      <div className="card flex flex-wrap items-center gap-3">
        <input aria-label="Nome do funil" className="min-w-0 flex-1 rounded-lg border-0 bg-transparent px-1 text-xl font-bold max-sm:basis-full text-forest-900 placeholder:text-forest-300 focus:ring-2 focus:ring-lime-300"
          value={name} onChange={(e) => setName(e.target.value)} readOnly={readOnly} maxLength={120} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={readOnly || pending} onClick={toggle}
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold transition ${enabled ? 'bg-lime-300 text-forest-900' : 'bg-forest-50 text-forest-500 hover:bg-forest-100'}`}>
            <span className={`relative h-4 w-7 rounded-full transition ${enabled ? 'bg-leaf-600' : 'bg-forest-200'}`}><span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${enabled ? 'left-3.5' : 'left-0.5'}`} /></span>
            {enabled ? 'Ligado' : 'Desligado'}
          </button>
          {canManage && (
            <button type="button" className="btn" disabled={pending || !dirty || probs.length > 0} onClick={() => void save()}>
              {pending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
              {dirty ? 'Salvar' : 'Salvo'}
            </button>
          )}
        </div>
        {msg && <p role="status" className={`w-full text-sm ${msg.ok ? 'text-leaf-600' : 'text-red-600'}`}>{msg.text}</p>}
        {probs.length > 0 && (
          <p className="w-full text-sm text-red-600">Para salvar, complete: {[...new Set(probs.map((p) => p.message))].slice(0, 3).join(' · ')}</p>
        )}
      </div>

      {/* Quando começa */}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold text-forest-900">Quando começa</h2>
          <div className="tabs no-scrollbar" role="tablist" aria-label="Gatilho">
            {(Object.keys(TRIGGER_LABEL) as Trigger[]).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={trigger === t} aria-current={trigger === t ? 'page' : undefined} disabled={readOnly}
                className="tab" onClick={() => setTrigger(t)}>{TRIGGER_LABEL[t]}</button>
            ))}
          </div>
        </div>
        <p className="text-sm text-forest-500">{TRIGGER_HELP[trigger]}</p>
        {trigger === 'keyword' && (
          <label className="label">Palavras-chave (separe por vírgula)
            <input className="input mt-1" value={keywords} onChange={(e) => setKeywords(e.target.value)} readOnly={readOnly} placeholder="preço, valor, quero comprar" /></label>
        )}
        {trigger === 'ad' && (
          <div className="grid gap-4 md:grid-cols-2">
            <fieldset disabled={readOnly} className="space-y-2">
              <legend className="label mb-1">Campanhas do Nutra</legend>
              {campaigns.length === 0 ? <p className="text-xs text-forest-400">Nenhuma campanha cadastrada em Tráfego › Campanhas.</p> : (
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">{campaigns.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-forest-800 hover:bg-forest-50">
                    <input type="checkbox" className="accent-leaf-600" checked={campaignIds.includes(c.id)}
                      onChange={(e) => setCampaignIds(e.target.checked ? [...campaignIds, c.id] : campaignIds.filter((x) => x !== c.id))} />{c.name}
                  </label>))}</div>
              )}
            </fieldset>
            <fieldset disabled={readOnly} className="space-y-2">
              <legend className="label mb-1">Criativos (importados da Meta)</legend>
              {adsByCampaign.length === 0 ? <p className="text-xs text-forest-400">Os criativos aparecem aqui depois da importação em Tráfego › Conexões.</p> : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">{adsByCampaign.map(([camp, list]) => (
                  <div key={camp}>
                    <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-forest-400">{camp}</p>
                    {list.map((a) => (
                      <label key={a.adId} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-forest-800 hover:bg-forest-50">
                        <input type="checkbox" className="accent-leaf-600" checked={adIds.includes(a.adId)}
                          onChange={(e) => setAdIds(e.target.checked ? [...adIds, a.adId] : adIds.filter((x) => x !== a.adId))} />
                        <span className="truncate">{a.name}</span>
                      </label>))}
                  </div>))}</div>
              )}
            </fieldset>
          </div>
        )}
      </section>

      {/* Passos */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-forest-900">Passos</h2>
          <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <div className="flex items-center gap-1">
              <button type="button" className="btn-secondary px-2.5 text-sm" disabled={!hist.current.past.length} onClick={undo} title="Desfazer (Ctrl/⌘ + Z)">↶ Desfazer</button>
              <button type="button" className="btn-secondary px-2.5 text-sm" disabled={!hist.current.future.length} onClick={redo} title="Refazer (Ctrl/⌘ + Shift + Z)">↷ Refazer</button>
            </div>
          )}
          <div className="tabs no-scrollbar" role="tablist" aria-label="Visualização">
            {(['quadro', 'lista'] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} aria-current={view === v ? 'page' : undefined} className="tab"
                onClick={() => { if (v === 'quadro' && needsLayout(flow)) setFlow(layout(flow)); setView(v); }}>{v === 'lista' ? 'Lista' : 'Quadro'}</button>
            ))}
          </div>
          </div>
        </div>
        {warns.map((w) => <p key={w} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{w}</p>)}
        {view === 'lista'
          ? <div className="card"><ListView flow={flow} media={media} readOnly={readOnly} problems={badNodes} reach={reach} onFlow={setFlow} onMediaAdded={(m) => setMedia((x) => [m, ...x])} /></div>
          : <BoardView flow={flow} media={media} readOnly={readOnly} problems={badNodes} reach={reach} onFlow={setFlow} onMediaAdded={(m) => setMedia((x) => [m, ...x])} />}
      </section>

      {/* Contatos e números */}
      <section className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="card space-y-3">
          <h2 className="font-bold text-forest-900">Últimos contatos neste funil</h2>
          {runs.length === 0 ? <p className="text-sm text-forest-500">Ninguém entrou ainda.</p> : (
            <ul className="divide-y divide-forest-100">{runs.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <Link href={`/atendimentos/${r.conversationId}`} className="truncate text-sm font-semibold text-forest-900 hover:underline">{r.contact}</Link>
                <span className="shrink-0 text-xs text-forest-500" title={r.detail ?? undefined}>{RUN[r.status] ?? r.status}</span>
              </li>))}</ul>
          )}
        </div>
        <div className="card space-y-3">
          <h2 className="font-bold text-forest-900">Últimos 30 dias</h2>
          <dl className="grid grid-cols-2 gap-2">
            {[['Entraram', funnel.stats.entered], ['No funil agora', funnel.stats.active], ['Para a atendente', funnel.stats.handedOff], ['Concluíram', funnel.stats.done]].map(([l, v]) => (
              <div key={l as string} className="rounded-xl bg-forest-50/70 p-3"><dd className="text-xl font-bold tabular-nums text-forest-900">{v}</dd><dt className="text-xs text-forest-500">{l}</dt></div>
            ))}
          </dl>
          {canManage && (
            <ActionForm action={deleteFunnelAction} submit="Apagar funil" submitClass="text-sm font-semibold text-forest-400 hover:text-red-600" inline confirm="Apagar este funil e o histórico dele? Quem estiver no meio do funil para de receber mensagens.">
              <input type="hidden" name="funnelId" value={funnel.id} />
            </ActionForm>
          )}
        </div>
      </section>
    </div>
  );
}
