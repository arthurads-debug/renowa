'use client';
/** Editor do texto de um aviso: os botões colocam os dados do Nutra no meio do texto e a prévia mostra como a mensagem chega. */
import { useRef, useState } from 'react';
import { waProblems, waSamples, waShow, waTidy, type WaField } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { saveTextAction } from './actions';
import { Bubble } from './bubble';

export function TextEditor({ kind, title, body, fields }: { kind?: string; title?: string; body: string; fields: WaField[] }) {
  const [text, setText] = useState(body); const area = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState(title ?? '');
  const put = (key: string) => {
    const el = area.current; const a = el?.selectionStart ?? text.length; const b = el?.selectionEnd ?? a; const add = `{${key}}`;
    setText(text.slice(0, a) + add + text.slice(b)); requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + add.length, a + add.length); });
  };
  const same = waTidy(text) === body && name.trim() === (title ?? ''); const problems = same || !text.trim() ? [] : waProblems(text, fields);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
      <ActionForm action={saveTextAction} submit="Salvar e enviar para a Meta" className="min-w-0 space-y-3" confirm="Enviar este texto para a análise da Meta?">
        {kind && <input type="hidden" name="kind" value={kind} />}
        {title !== undefined && <label className="label">Nome do aviso<input name="title" required minLength={3} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Fechamento da tarde" className="input mt-1" /></label>}
        <label className="label">Texto<textarea ref={area} name="body" required rows={9} maxLength={1024} value={text} onChange={(e) => setText(e.target.value)} className="input mt-1 leading-relaxed" /></label>
        <div>
          <p className="text-xs text-forest-500">Toque para colocar um dado do Nutra onde está o cursor. Para negrito, use *asteriscos*.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{fields.map((x) => <button key={x.key} type="button" onClick={() => put(x.key)} className="rounded-full border border-forest-100 bg-forest-50 px-3 py-1.5 text-xs font-semibold text-forest-700 hover:border-leaf-500">+ {x.label}</button>)}</div>
        </div>
        {problems.length > 0 && <ul role="alert" className="space-y-1 text-sm text-red-600">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      </ActionForm>
      <div><p className="mb-2 text-xs font-semibold text-forest-500">Prévia, com dados de exemplo</p><Bubble text={waShow(waTidy(text), waSamples(fields)) || 'Escreva o texto ao lado.'} /></div>
    </div>
  );
}
