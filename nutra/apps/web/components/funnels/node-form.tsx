'use client';
import { useRef, useState } from 'react';
import { LIMITS, STEP, UNIT_LABEL, blank, summary, uid, type Flow, type MediaItem, type Node, type Question, type Reply } from './model';

export function StepIcon({ type, className = 'h-4 w-4' }: { type: Node['type']; className?: string }) {
  const p = { viewBox: '0 0 24 24', className, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (type) {
    case 'text': return <svg {...p}><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></svg>;
    case 'media': return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 16 5-5 4 4 3-3 6 6" /><circle cx="16" cy="9" r="1.4" /></svg>;
    case 'wait': return <svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>;
    case 'question': return <svg {...p}><path d="M4 5h16v11H9l-5 4z" /><path d="M10 9.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9M12 14h0" /></svg>;
    case 'reply': return <svg {...p}><path d="M4 5h16v11H9l-5 4z" /><path d="M8.5 10.5h0M12 10.5h0M15.5 10.5h0" strokeWidth={2.6} /></svg>;
    case 'handoff': return <svg {...p}><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 11h5m-2-2 2 2-2 2" /></svg>;
    case 'end': return <svg {...p}><circle cx="12" cy="12" r="8" /><path d="M9 9h6v6H9z" /></svg>;
  }
}

/** Seletor "segue para…" usado no quadro (no modo lista a ligação é feita pela posição). */
function TargetSelect({ flow, media, value, self, onChange, label }: { flow: Flow; media: MediaItem[]; value: string | null; self: string; onChange: (v: string | null) => void; label: string }) {
  return (
    <label className="label">{label}
      <select className="input mt-1" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">— termina aqui —</option>
        {flow.nodes.filter((n) => n.id !== self).map((n) => <option key={n.id} value={n.id}>{STEP[n.type].label}: {summary(n, media).slice(0, 40)}</option>)}
      </select>
    </label>
  );
}

function Counter({ v, max }: { v: string; max: number }) {
  return <span className={`text-[11px] tabular-nums ${v.length > max ? 'text-red-600' : 'text-forest-400'}`}>{v.length}/{max}</span>;
}

function Typing({ value, onChange, label = 'Mostrar “digitando…” antes' }: { value: number; onChange: (v: number) => void; label?: string }) {
  return (
    <label className="label">{label}
      <div className="mt-1 flex items-center gap-3">
        <input type="range" min={0} max={LIMITS.typingMax} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-leaf-600" />
        <span className="w-14 shrink-0 text-right text-sm tabular-nums text-forest-700">{value ? `${value} s` : 'não'}</span>
      </div>
    </label>
  );
}

/**
 * Indicador antes do áudio. A Cloud API só tem o tipo "text" ("digitando…"); não existe "gravando áudio…"
 * (documentação oficial de typing indicators, relida em 2026-12-09). A tela diz isso em vez de prometer.
 */
function MediaIndicator({ value, audio, onChange }: { value: number; audio: boolean | null; onChange: (v: number) => void }) {
  const what = audio === false ? 'o arquivo' : 'o áudio';
  return (
    <div className="space-y-3 rounded-xl bg-forest-50/60 p-3">
      <label className="flex items-center gap-2 text-sm font-medium text-forest-800">
        <input type="checkbox" className="accent-leaf-600" checked={value > 0} onChange={(e) => onChange(e.target.checked ? 8 : 0)} />
        Mostrar indicador antes {audio === false ? 'do arquivo' : 'do áudio'}
      </label>
      {value > 0 && (
        <label className="label">Duração
          <div className="mt-1 flex items-center gap-3">
            <input type="range" min={1} max={LIMITS.typingMax} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-leaf-600" />
            <span className="w-14 shrink-0 text-right text-sm tabular-nums text-forest-700">{value} s</span>
          </div>
        </label>
      )}
      {audio !== false ? (
        <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-xs leading-relaxed text-amber-900">
          O WhatsApp oficial (Cloud API) não oferece “gravando áudio…”: o único indicador que a Meta libera é <b>“digitando…”</b>.
          {value > 0 ? ` O cliente vê “digitando…” por ${value} s e recebe ${what} logo em seguida.` : ` Ligado, o cliente vê “digitando…” antes de receber ${what}.`}
          {' '}O indicador dura no máximo 25 s, marca a última mensagem do cliente como lida e só aparece se ele já escreveu para o número.
        </p>
      ) : (
        <p className="text-xs text-forest-400">O cliente vê “digitando…” {value > 0 ? `por ${value} s ` : ''}antes de receber {what} (no máximo 25 s; marca a última mensagem dele como lida).</p>
      )}
    </div>
  );
}

/** Palavras separadas por vírgula (o texto digitado fica como está até sair do campo). */
function Keywords({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(', '));
  const split = (t: string) => [...new Set(t.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, LIMITS.routeWords);
  return (
    <input className="input" value={text} placeholder="preço, valor, quanto custa"
      onChange={(e) => { setText(e.target.value); onChange(split(e.target.value)); }}
      onBlur={() => setText(split(text).join(', '))} />
  );
}

export function NodeForm({ node, flow, media, board, readOnly, onChange, onFlow, onMediaAdded }: {
  node: Node; flow: Flow; media: MediaItem[]; board: boolean; readOnly: boolean;
  onChange: (patch: Partial<Node>) => void; onFlow: (f: Flow) => void; onMediaAdded: (m: MediaItem) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const target = (label: string, value: string | null, set: (v: string | null) => void) =>
    board ? <TargetSelect flow={flow} media={media} value={value} self={node.id} onChange={set} label={label} /> : null;

  async function send(f: File) {
    setUpload({ busy: true, error: null });
    try {
      const body = new FormData(); body.append('file', f);
      const res = await fetch('/nutra/api/funis/midia', { method: 'POST', body });
      const j = await res.json().catch(() => ({})) as { id?: string; kind?: MediaItem['kind']; fileName?: string; voice?: boolean; sizeBytes?: number; error?: string };
      if (!res.ok || !j.id) throw new Error(j.error ?? 'Não foi possível enviar o arquivo.');
      onMediaAdded({ id: j.id, kind: j.kind!, fileName: j.fileName!, voice: !!j.voice, sizeBytes: j.sizeBytes ?? f.size });
      onChange({ mediaId: j.id } as Partial<Node>);
      setUpload({ busy: false, error: null });
    } catch (e) { setUpload({ busy: false, error: (e as Error).message }); }
  }

  return (
    <fieldset disabled={readOnly} className="space-y-4">
      {node.type === 'text' && <>
        <label className="label">Mensagem
          <textarea className="input mt-1" rows={4} maxLength={LIMITS.text} value={node.text} onChange={(e) => onChange({ text: e.target.value })}
            placeholder="Oi, {primeiro_nome}! Que bom que você chamou 😊" />
          <span className="mt-1 flex justify-between text-xs font-normal text-forest-400"><span>Use {'{primeiro_nome}'} ou {'{nome}'} para chamar pelo nome.</span><Counter v={node.text} max={LIMITS.text} /></span>
        </label>
        <Typing value={node.typing} onChange={(typing) => onChange({ typing })} />
        {target('Depois segue para', node.next, (next) => onChange({ next }))}
      </>}

      {node.type === 'media' && (() => {
        const m = media.find((x) => x.id === node.mediaId);
        return <>
          <div className="space-y-2">
            <p className="label">Arquivo</p>
            <select className="input" value={node.mediaId} onChange={(e) => onChange({ mediaId: e.target.value } as Partial<Node>)}>
              <option value="">— escolha um arquivo —</option>
              {media.map((x) => <option key={x.id} value={x.id}>{x.voice ? '🎙 ' : x.kind === 'audio' ? '🎵 ' : x.kind === 'image' ? '🖼 ' : x.kind === 'video' ? '🎬 ' : '📄 '}{x.fileName}</option>)}
            </select>
            <input ref={file} type="file" hidden accept=".ogg,.opus,.mp3,.m4a,.aac,.jpg,.jpeg,.png,.webp,.mp4,.pdf,audio/*,image/jpeg,image/png,image/webp,video/mp4,application/pdf"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); e.target.value = ''; }} />
            <button type="button" className="btn-secondary w-full text-sm" disabled={upload.busy} onClick={() => file.current?.click()}>
              {upload.busy ? 'Enviando…' : 'Subir arquivo do computador'}
            </button>
            {upload.error && <p className="text-xs text-red-600">{upload.error}</p>}
            <p className="text-xs text-forest-400">Áudio em <b>.ogg/.opus</b> chega como áudio gravado na hora (o do próprio WhatsApp). MP3/M4A chegam como arquivo de áudio. Até 4 MB.</p>
          </div>
          {m && m.kind !== 'audio' && (
            <label className="label">Legenda (opcional)
              <textarea className="input mt-1" rows={2} maxLength={LIMITS.caption} value={node.caption} onChange={(e) => onChange({ caption: e.target.value } as Partial<Node>)} />
            </label>
          )}
          <MediaIndicator value={node.typing} audio={m ? m.kind === 'audio' : null} onChange={(typing) => onChange({ typing })} />
          {target('Depois segue para', node.next, (next) => onChange({ next }))}
        </>;
      })()}

      {node.type === 'wait' && <>
        <div className="grid grid-cols-2 gap-3">
          <label className="label">Esperar
            <input type="number" min={1} max={10000} className="input mt-1" value={node.amount} onChange={(e) => onChange({ amount: Math.max(1, Number(e.target.value) || 1) })} /></label>
          <label className="label">&nbsp;
            <select className="input mt-1" value={node.unit} onChange={(e) => onChange({ unit: e.target.value as 's' })}>
              {Object.entries(UNIT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <p className="text-xs text-forest-400">Esperas de até 20 segundos acontecem na hora; as maiores voltam sozinhas no horário certo (conferido a cada minuto).</p>
        {target('Depois segue para', node.next, (next) => onChange({ next }))}
      </>}

      {node.type === 'reply' && <ReplyForm r={node} flow={flow} media={media} board={board} onChange={onChange} onFlow={onFlow} />}

      {node.type === 'question' && <QuestionForm q={node} flow={flow} media={media} board={board} onChange={onChange} onFlow={onFlow} />}

      {node.type === 'handoff' && <>
        <label className="label">Recado para a atendente (opcional)
          <input className="input mt-1" maxLength={300} value={node.note} onChange={(e) => onChange({ note: e.target.value })} placeholder="Ex.: Quer o tratamento de 60 dias" /></label>
        <p className="text-xs text-forest-400">A conversa vai para a atendente responsável (ou para a próxima da fila), que recebe um aviso. O robô não manda mais nada.</p>
      </>}

      {node.type === 'end' && <p className="text-sm text-forest-500">O funil termina aqui sem avisar ninguém. Use “Passar para a atendente” se alguém precisa continuar a conversa.</p>}
    </fieldset>
  );
}

function QuestionForm({ q, flow, media, board, onChange, onFlow }: { q: Question; flow: Flow; media: MediaItem[]; board: boolean; onChange: (p: Partial<Node>) => void; onFlow: (f: Flow) => void }) {
  const buttons = q.options.length <= LIMITS.buttonsMax;
  const max = buttons ? LIMITS.buttonTitle : LIMITS.listTitle;
  /** Liga/desliga um caminho extra; ao ligar já cria o primeiro passo dele (a atendente ou um lembrete). */
  const lane = (key: 'otherNext' | 'timeoutNext', on: boolean, type: 'handoff' | 'text') => {
    if (!on) { onFlow({ ...flow, nodes: flow.nodes.map((n) => (n.id === q.id ? { ...q, [key]: null, ...(key === 'timeoutNext' ? { timeout: null } : {}) } : n)) }); return; }
    const n = blank(type);
    if (n.type === 'text') n.text = 'Ainda está por aí, {primeiro_nome}? 😊';
    const patch = key === 'timeoutNext' ? { timeoutNext: n.id, timeout: q.timeout ?? { amount: 1, unit: 'h' as const } } : { otherNext: n.id };
    onFlow({ ...flow, nodes: [...flow.nodes.map((x) => (x.id === q.id ? { ...q, ...patch } : x)), { ...n, x: q.x + 300, y: q.y + 160 }] });
  };
  const setOpt = (id: string, patch: Partial<Question['options'][number]>) => onChange({ options: q.options.map((o) => (o.id === id ? { ...o, ...patch } : o)) } as Partial<Node>);
  return <>
    <label className="label">Pergunta
      <textarea className="input mt-1" rows={3} value={q.text} onChange={(e) => onChange({ text: e.target.value } as Partial<Node>)} placeholder="Qual é o seu objetivo?" />
      <span className="mt-1 flex justify-end"><Counter v={q.text} max={buttons ? LIMITS.buttonBody : LIMITS.text} /></span>
    </label>
    <div className="space-y-2">
      <p className="label">{buttons ? 'Botões (até 3)' : 'Opções da lista (até 10)'}</p>
      {q.options.map((o, i) => (
        <div key={o.id} className="space-y-1.5 rounded-xl border border-forest-100 p-2.5">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-lime-200 text-xs font-bold text-forest-900">{i + 1}</span>
            <input className="input" value={o.label} maxLength={LIMITS.listTitle} onChange={(e) => setOpt(o.id, { label: e.target.value })} placeholder="Texto do botão" />
            <Counter v={o.label} max={max} />
            {q.options.length > 1 && (
              <button type="button" aria-label="Tirar opção" className="shrink-0 rounded-lg p-1.5 text-forest-400 hover:bg-forest-50 hover:text-red-600"
                onClick={() => onChange({ options: q.options.filter((x) => x.id !== o.id) } as Partial<Node>)}>✕</button>
            )}
          </div>
          {board && <TargetSelect flow={flow} media={media} value={o.next} self={q.id} onChange={(next) => setOpt(o.id, { next })} label="Se tocar, segue para" />}
        </div>
      ))}
      {q.options.length < LIMITS.listMax && (
        <button type="button" className="text-sm font-semibold text-leaf-700 hover:text-forest-900"
          onClick={() => onChange({ options: [...q.options, { id: uid(), label: '', next: null }] } as Partial<Node>)}>+ Adicionar opção</button>
      )}
      {!buttons && (
        <label className="label">Texto do botão que abre a lista
          <input className="input mt-1" maxLength={LIMITS.listButton} value={q.listButton} onChange={(e) => onChange({ listButton: e.target.value } as Partial<Node>)} /></label>
      )}
      <p className="text-xs text-forest-400">{buttons ? 'Até 3 opções aparecem como botões. Com 4 ou mais, viram uma lista.' : 'Com 4 ou mais opções o WhatsApp mostra uma lista.'} O cliente também pode digitar a resposta ou o número.</p>
    </div>
    <div className="space-y-3 rounded-xl bg-forest-50/60 p-3">
      <label className="flex items-center gap-2 text-sm font-medium text-forest-800">
        <input type="checkbox" className="accent-leaf-600" checked={q.otherNext !== null} onChange={(e) => lane('otherNext', e.target.checked, 'handoff')} />
        Caminho para outra resposta
      </label>
      <p className="-mt-2 text-xs text-forest-400">Sem isso, o robô pergunta de novo uma vez e, se ainda não entender, passa para a atendente.</p>
      {q.otherNext !== null && board && <TargetSelect flow={flow} media={media} value={q.otherNext} self={q.id} onChange={(v) => onChange({ otherNext: v } as Partial<Node>)} label="Outra resposta segue para" />}
      <label className="flex items-center gap-2 text-sm font-medium text-forest-800">
        <input type="checkbox" className="accent-leaf-600" checked={q.timeout !== null} onChange={(e) => lane('timeoutNext', e.target.checked, 'text')} />
        Se não responder em…
      </label>
      {q.timeout && (
        <div className="grid grid-cols-2 gap-3">
          <input type="number" min={1} max={10000} className="input" value={q.timeout.amount} onChange={(e) => onChange({ timeout: { ...q.timeout!, amount: Math.max(1, Number(e.target.value) || 1) } } as Partial<Node>)} />
          <select className="input" value={q.timeout.unit} onChange={(e) => onChange({ timeout: { ...q.timeout!, unit: e.target.value as 'h' } } as Partial<Node>)}>
            {Object.entries(UNIT_LABEL).filter(([k]) => k !== 's').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
      )}
      {q.timeout && board && <TargetSelect flow={flow} media={media} value={q.timeoutNext} self={q.id} onChange={(v) => onChange({ timeoutNext: v } as Partial<Node>)} label="Sem resposta segue para" />}
    </div>
    <Typing value={q.typing} onChange={(typing) => onChange({ typing } as Partial<Node>)} />
  </>;
}

function ReplyForm({ r, flow, media, board, onChange, onFlow }: { r: Reply; flow: Flow; media: MediaItem[]; board: boolean; onChange: (p: Partial<Node>) => void; onFlow: (f: Flow) => void }) {
  const setRoute = (id: string, patch: Partial<Reply['routes'][number]>) => onChange({ routes: r.routes.map((o) => (o.id === id ? { ...o, ...patch } : o)) } as Partial<Node>);
  const timeout = (on: boolean) => {
    if (!on) { onChange({ timeout: null, timeoutNext: null } as Partial<Node>); return; }
    const n = blank('text');
    if (n.type === 'text') n.text = 'Ainda está por aí, {primeiro_nome}? 😊';
    onFlow({ ...flow, nodes: [...flow.nodes.map((x) => (x.id === r.id ? { ...r, timeout: { amount: 1, unit: 'h' as const }, timeoutNext: n.id } : x)), { ...n, x: r.x + 340, y: r.y + 200 }] });
  };
  return <>
    <p className="text-sm text-forest-600">O funil para aqui até o cliente mandar qualquer mensagem (texto, áudio, foto…). Quando ele responde, segue pela ligação.</p>
    <div className="space-y-2">
      <p className="label">Caminhos por palavra (opcional)</p>
      {r.routes.map((o, i) => (
        <div key={o.id} className="space-y-1.5 rounded-xl border border-forest-100 p-2.5">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-lime-200 text-xs font-bold text-forest-900">{i + 1}</span>
            <Keywords value={o.keywords} onChange={(keywords) => setRoute(o.id, { keywords })} />
            <button type="button" aria-label="Tirar caminho" className="shrink-0 rounded-lg p-1.5 text-forest-400 hover:bg-forest-50 hover:text-red-600"
              onClick={() => onChange({ routes: r.routes.filter((x) => x.id !== o.id) } as Partial<Node>)}>✕</button>
          </div>
          {board && <TargetSelect flow={flow} media={media} value={o.next} self={r.id} onChange={(next) => setRoute(o.id, { next })} label="Se a resposta tiver uma delas, segue para" />}
        </div>
      ))}
      {r.routes.length < LIMITS.routesMax && (
        <button type="button" className="text-sm font-semibold text-leaf-700 hover:text-forest-900"
          onClick={() => onChange({ routes: [...r.routes, { id: uid(), keywords: [], next: null }] } as Partial<Node>)}>+ Caminho por palavra</button>
      )}
      <p className="text-xs text-forest-400">Separe as palavras por vírgula. Vale a palavra inteira, sem diferenciar acento e maiúscula; o primeiro caminho que bater é o escolhido.</p>
    </div>
    {board && <TargetSelect flow={flow} media={media} value={r.next} self="" onChange={(next) => onChange({ next } as Partial<Node>)} label={r.routes.length ? 'Qualquer outra resposta segue para' : 'Quando responder, segue para'} />}
    <div className="space-y-3 rounded-xl bg-forest-50/60 p-3">
      <label className="flex items-center gap-2 text-sm font-medium text-forest-800">
        <input type="checkbox" className="accent-leaf-600" checked={r.timeout !== null} onChange={(e) => timeout(e.target.checked)} />
        Se não responder em…
      </label>
      {r.timeout && (
        <div className="grid grid-cols-2 gap-3">
          <input type="number" min={1} max={10000} className="input" value={r.timeout.amount} onChange={(e) => onChange({ timeout: { ...r.timeout!, amount: Math.max(1, Number(e.target.value) || 1) } } as Partial<Node>)} />
          <select className="input" value={r.timeout.unit} onChange={(e) => onChange({ timeout: { ...r.timeout!, unit: e.target.value as 'h' } } as Partial<Node>)}>
            {Object.entries(UNIT_LABEL).filter(([k]) => k !== 's').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
      )}
      {r.timeout && board && <TargetSelect flow={flow} media={media} value={r.timeoutNext} self={r.id} onChange={(v) => onChange({ timeoutNext: v } as Partial<Node>)} label="Sem resposta segue para" />}
      {!r.timeout && <p className="-mt-1 text-xs text-forest-400">Sem prazo, o contato fica esperando até responder (a atendente pode parar o funil na conversa).</p>}
    </div>
  </>;
}
