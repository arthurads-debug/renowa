'use client';
import { createContext, memo, useContext, useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { FLOW_CATEGORIES, type FlowIssue } from '@nutra/validation';
import { nodeIcon, Trash, TriangleExclamationPoint } from './icons';
import { Field, type VarOption } from './fields';
import { defOf, portsFor, type BlockNode, type EditorOptions } from './model';

export interface EditorCtx {
  update: (id: string, patch: { label?: string; config?: Record<string, unknown> }) => void;
  remove: (id: string) => void;
  opts: EditorOptions; vars: VarOption[]; issues: Map<string, FlowIssue[]>;
  /** blocos por onde a simulação passou, e o atual */ trail: Set<string>; current: string | null;
  readOnly: boolean;
}
export const Ctx = createContext<EditorCtx | null>(null);

export const CAT_TONE: Record<string, string> = {
  trigger: 'bg-lime-400 text-forest-950', message: 'bg-leaf-600 text-white', logic: 'bg-forest-700 text-white', service: 'bg-leaf-800 text-white',
  internal: 'bg-forest-500 text-white', external: 'bg-forest-900 text-lime-300', ai: 'bg-lime-300 text-forest-900', end: 'bg-forest-300 text-forest-950',
};
const PORT_TONE: Record<string, string> = { error: '!bg-red-500', muted: '!bg-forest-300', branch: '!bg-leaf-500', ok: '!bg-leaf-600' };

function Block({ id, data, selected }: NodeProps<BlockNode>) {
  const c = useContext(Ctx)!;
  const def = defOf(data.type);
  const Icon = nodeIcon(def.icon);
  const ports = portsFor(data);
  const issues = c.issues.get(id) ?? [];
  const errs = issues.filter((i) => i.level === 'error');
  const updateInternals = useUpdateNodeInternals();
  const portKey = ports.map((p) => p.id).join('|');
  useEffect(() => { updateInternals(id); }, [id, portKey, updateInternals]);
  const summary = (() => { try { return def.summary?.(def.schema.parse(data.config) as never) ?? ''; } catch { return ''; } })();
  const inline = def.fields.filter((f) => f.inline && ['text', 'textarea', 'select', 'options', 'variable', 'tags'].includes(f.kind)).slice(0, 2);
  const onTrail = c.trail.has(id); const isCurrent = c.current === id;
  return (
    <div className={`group w-[280px] rounded-2xl border bg-white shadow-[0_6px_24px_-12px_rgba(14,33,27,.35)] transition
      ${selected ? 'border-leaf-500 ring-4 ring-leaf-500/15' : errs.length ? 'border-red-300' : 'border-forest-100'}
      ${isCurrent ? 'outline outline-2 outline-offset-4 outline-lime-400' : onTrail ? 'outline outline-1 outline-offset-2 outline-leaf-300' : ''}`}>
      {def.input && <Handle type="target" id="in" position={Position.Left} className="!h-3 !w-3 !border-2 !border-white !bg-forest-400" />}
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${CAT_TONE[def.category] ?? 'bg-forest-100'}`}><Icon size={16} /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold text-forest-950">{data.label || def.label}</div>
          <div className="truncate text-[11px] text-forest-400">{FLOW_CATEGORIES[def.category].label} · {id}</div>
        </div>
        {errs.length > 0 && <span title={errs.map((e) => e.message).join('\n')} className="text-red-500"><TriangleExclamationPoint size={16} /></span>}
        {!c.readOnly && <button type="button" aria-label="Apagar bloco" onClick={(e) => { e.stopPropagation(); c.remove(id); }}
          className="nodrag rounded-md p-1 text-forest-300 opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"><Trash size={14} /></button>}
      </div>
      <div className="px-3 pb-2 pt-2">
        {!c.readOnly && selected && inline.length > 0
          ? <div className="nodrag nowheel grid gap-2" onKeyDown={(e) => e.stopPropagation()}>
              {inline.map((f) => <Field key={f.key} compact f={f} type={data.type} config={data.config} opts={c.opts} vars={c.vars} set={(p) => c.update(id, { config: { ...data.config, ...p } })} />)}
            </div>
          : summary ? <p className="line-clamp-3 whitespace-pre-wrap text-[12.5px] leading-snug text-forest-600">{summary}</p>
          : <p className="text-[12px] text-forest-300">{def.description}</p>}
        {errs[0] && <p className="mt-1.5 rounded-lg bg-red-50 px-2 py-1 text-[11.5px] text-red-700">{errs[0].message}{errs.length > 1 ? ` (+${errs.length - 1})` : ''}</p>}
      </div>
      {ports.length > 0 && (
        <div className="border-t border-forest-100/80 py-1">
          {ports.map((p) => (
            <div key={p.id} className="relative flex h-7 items-center justify-end pr-4 text-[11.5px] font-medium text-forest-500">
              <span className={`truncate ${p.tone === 'error' ? 'text-red-500' : p.tone === 'muted' ? 'text-forest-400' : ''}`}>{p.label}</span>
              <Handle type="source" id={p.id} position={Position.Right} className={`!h-3 !w-3 !border-2 !border-white ${PORT_TONE[p.tone ?? 'ok'] ?? '!bg-leaf-600'}`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export const BlockCard = memo(Block);
