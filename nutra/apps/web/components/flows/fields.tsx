'use client';
import { useMemo } from 'react';
import {
  CONDITION_OPS, DURATION_UNITS, FLOW_LIMITS, FLOW_VARIABLES, newId, UNARY_OPS, UNIT_LABEL, type FieldDef, type FlowNodeType,
} from '@nutra/validation';
import { Plus, X } from './icons';
import type { EditorOptions } from './model';

type Obj = Record<string, unknown>;
type Set_ = (patch: Obj) => void;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const COUNT_MAX: Record<string, number> = { buttons: FLOW_LIMITS.buttons, rows: FLOW_LIMITS.listRows, options: FLOW_LIMITS.menuOptions, cases: FLOW_LIMITS.cases, branches: FLOW_LIMITS.branches };

/** Variáveis que o seletor oferece: as do sistema + as criadas por blocos do fluxo. */
export interface VarOption { path: string; label: string }
export function useVarOptions(declared: string[]): VarOption[] {
  return useMemo(() => [
    ...FLOW_VARIABLES.map((v) => ({ path: v.path, label: `${v.label} (${v.path})` })),
    ...[...new Set(declared)].sort().map((n) => ({ path: `vars.${n}`, label: `Variável do fluxo: ${n}` })),
  ], [declared]);
}

function VarInsert({ vars, onPick }: { vars: VarOption[]; onPick: (path: string) => void }) {
  return (
    <select aria-label="Inserir variável" className="nodrag rounded-lg border border-forest-100 bg-forest-50/60 px-2 py-1 text-[11.5px] text-forest-600" value=""
      onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      <option value="">{'{ }'} inserir variável</option>
      {vars.map((v) => <option key={v.path} value={v.path}>{v.label}</option>)}
    </select>
  );
}

const Row = ({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) => (
  <div className="flex items-start gap-1.5">
    <div className="grid flex-1 gap-1.5">{children}</div>
    <button type="button" onClick={onRemove} aria-label="Remover" className="mt-1.5 rounded-md p-1 text-forest-300 hover:bg-red-50 hover:text-red-600"><X size={14} /></button>
  </div>
);
const AddBtn = ({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: React.ReactNode }) => (
  <button type="button" disabled={disabled} onClick={onClick} className="inline-flex items-center gap-1 self-start rounded-lg px-2 py-1 text-xs font-semibold text-leaf-700 hover:bg-leaf-50 disabled:opacity-40">
    <Plus size={13} /> {children}
  </button>
);
const sm = 'input !rounded-lg !px-2.5 !py-1.5 !text-[13px]';

function Select({ value, onChange, options, empty }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; empty?: string }) {
  return (
    <select className={sm} value={value} onChange={(e) => onChange(e.target.value)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function Conditions({ value, onChange, vars }: { value: Obj[]; onChange: (v: Obj[]) => void; vars: VarOption[] }) {
  const set = (i: number, p: Obj) => onChange(value.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <div className="grid gap-2">
      {value.map((c, i) => (
        <Row key={i} onRemove={() => onChange(value.filter((_, j) => j !== i))}>
          <input className={sm} list="flow-vars" placeholder="variável (ex.: message.text)" value={str(c.left)} onChange={(e) => set(i, { left: e.target.value })} />
          <div className="flex gap-1.5">
            <select className={sm} value={str(c.op) || 'eq'} onChange={(e) => set(i, { op: e.target.value })}>
              {Object.entries(CONDITION_OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {!UNARY_OPS.has(c.op as never) && <input className={sm} placeholder="valor ou {{variável}}" value={str(c.right)} onChange={(e) => set(i, { right: e.target.value })} />}
          </div>
        </Row>
      ))}
      <AddBtn disabled={value.length >= FLOW_LIMITS.conditions} onClick={() => onChange([...value, { left: '', op: 'eq', right: '' }])}>condição</AddBtn>
      <datalist id="flow-vars">{vars.map((v) => <option key={v.path} value={v.path}>{v.label}</option>)}</datalist>
    </div>
  );
}

function Duration({ value, onChange }: { value: Obj; onChange: (v: Obj) => void }) {
  return (
    <div className="flex gap-1.5">
      <input type="number" min={1} max={10000} className={`${sm} w-24`} value={str(value.amount ?? 1)} onChange={(e) => onChange({ ...value, amount: Math.max(1, Number(e.target.value) || 1) })} />
      <select className={sm} value={str(value.unit ?? 'm')} onChange={(e) => onChange({ ...value, unit: e.target.value })}>
        {DURATION_UNITS.map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
      </select>
    </div>
  );
}

/** Um campo do formulário, desenhado a partir do `FieldDef` do registro. */
export function Field({ f, config, set, opts, vars, type, compact }: {
  f: FieldDef; config: Obj; set: Set_; opts: EditorOptions; vars: VarOption[]; type: FlowNodeType; compact?: boolean;
}) {
  if (f.showIf && !f.showIf.in.includes(config[f.showIf.key] as never)) return null;
  const v = config[f.key];
  const put = (x: unknown) => set({ [f.key]: x });
  const ids = (xs: { id: string; name: string }[], empty = 'Escolha…') => <Select value={str(v)} empty={empty} onChange={(x) => put(x || null)} options={xs.map((x) => ({ value: x.id, label: x.name }))} />;
  let body: React.ReactNode;
  switch (f.kind) {
    case 'text': case 'variable':
      body = <div className="flex gap-1.5"><input className={sm} value={str(v)} placeholder={f.placeholder ?? (f.kind === 'variable' ? 'nome_da_variavel' : '')} onChange={(e) => put(e.target.value)} />
        {f.kind === 'text' && !compact && <VarInsert vars={vars} onPick={(p) => put(`${str(v)}{{${p}}}`)} />}</div>;
      break;
    case 'textarea': case 'json':
      body = (
        <div className="grid gap-1">
          <textarea className={`${sm} nowheel min-h-[84px] ${f.kind === 'json' ? 'font-mono text-[12px]' : ''}`} rows={compact ? 3 : 5} value={str(v)} placeholder={f.placeholder} onChange={(e) => put(e.target.value)} />
          <div className="flex justify-between gap-2"><VarInsert vars={vars} onPick={(p) => put(`${str(v)}{{${p}}}`)} /><span className="text-[11px] text-forest-300">{str(v).length}</span></div>
        </div>
      );
      break;
    case 'number':
      body = <input type="number" className={sm} min={f.min} max={f.max} value={str(v)} onChange={(e) => put(e.target.value === '' ? 0 : Number(e.target.value))} />;
      break;
    case 'select':
      body = <Select value={str(v)} onChange={(x) => put(typeof v === 'number' ? Number(x) : typeof v === 'boolean' ? x === 'true' : x)} options={[...(f.options ?? [])]} />;
      break;
    case 'toggle':
      body = <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" className="accent-leaf-600" checked={!!v} onChange={(e) => put(e.target.checked)} /> {f.help ?? 'Ativado'}</label>;
      break;
    case 'tags':
      body = <input className={sm} placeholder="separe por vírgula" defaultValue={arr<string>(v).join(', ')} onBlur={(e) => put(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />;
      break;
    case 'options': case 'rows': case 'categories': {
      const list = arr<Obj>(v); const max = COUNT_MAX[f.key] ?? (f.kind === 'categories' ? FLOW_LIMITS.categories : 20);
      const upd = (i: number, p: Obj) => put(list.map((o, j) => (j === i ? { ...o, ...p } : o)));
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => (
            <Row key={str(o.id) || i} onRemove={() => put(list.filter((_, j) => j !== i))}>
              <div className="flex items-center gap-1.5">
                {f.kind === 'options' && type === 'msg.menu' && <span className="w-5 text-right text-xs font-semibold text-forest-400">{i + 1}</span>}
                <input className={sm} maxLength={f.max} value={str(o.label)} placeholder="texto da opção" onChange={(e) => upd(i, { label: e.target.value })} />
              </div>
              {(f.kind === 'rows' || f.kind === 'categories') && !compact &&
                <input className={sm} maxLength={f.kind === 'rows' ? FLOW_LIMITS.listDescription : 200} value={str(o.description)} placeholder={f.kind === 'rows' ? 'descrição (opcional)' : 'quando usar esta categoria'} onChange={(e) => upd(i, { description: e.target.value })} />}
            </Row>
          ))}
          <AddBtn disabled={list.length >= max} onClick={() => put([...list, { id: newId('o'), label: '', ...(f.kind !== 'options' ? { description: '' } : {}) }])}>opção</AddBtn>
        </div>
      );
      break;
    }
    case 'variants': {
      const list = arr<string>(v);
      body = (
        <div className="grid gap-1.5">
          {list.map((t, i) => <Row key={i} onRemove={() => put(list.filter((_, j) => j !== i))}><textarea className={`${sm} nowheel`} rows={2} value={t} placeholder={`variação ${i + 1}`} onChange={(e) => put(list.map((x, j) => (j === i ? e.target.value : x)))} /></Row>)}
          <AddBtn disabled={list.length >= FLOW_LIMITS.variants} onClick={() => put([...list, ''])}>variação</AddBtn>
        </div>
      );
      break;
    }
    case 'weights': {
      const list = arr<Obj>(v);
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => (
            <Row key={str(o.id)} onRemove={() => list.length > 2 && put(list.filter((_, j) => j !== i))}>
              <div className="flex gap-1.5">
                <input className={sm} value={str(o.label)} placeholder={`caminho ${String.fromCharCode(65 + i)}`} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <input type="number" min={0} max={100} className={`${sm} w-20`} value={str(o.weight)} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) || 0 } : x)))} />
              </div>
            </Row>
          ))}
          <AddBtn disabled={list.length >= FLOW_LIMITS.variants} onClick={() => put([...list, { id: newId('v'), label: '', weight: 50 }])}>caminho</AddBtn>
        </div>
      );
      break;
    }
    case 'conditions':
      body = <Conditions vars={vars} value={arr<Obj>(v)} onChange={put} />;
      break;
    case 'branches': {
      const list = arr<Obj>(v);
      const upd = (i: number, p: Obj) => put(list.map((o, j) => (j === i ? { ...o, ...p } : o)));
      body = (
        <div className="grid gap-3">
          {list.map((b, i) => (
            <div key={str(b.id)} className="rounded-xl border border-forest-100 p-2.5">
              <Row onRemove={() => put(list.filter((_, j) => j !== i))}>
                <div className="flex gap-1.5">
                  <input className={sm} value={str(b.label)} placeholder={`caminho ${i + 1}`} onChange={(e) => upd(i, { label: e.target.value })} />
                  <select className={`${sm} w-28`} value={str(b.combinator) || 'and'} onChange={(e) => upd(i, { combinator: e.target.value })}><option value="and">todas</option><option value="or">qualquer uma</option></select>
                </div>
              </Row>
              {!compact && <div className="mt-2"><Conditions vars={vars} value={arr<Obj>(b.conditions)} onChange={(c) => upd(i, { conditions: c })} /></div>}
            </div>
          ))}
          <AddBtn disabled={list.length >= FLOW_LIMITS.branches} onClick={() => put([...list, { id: newId('b'), label: '', combinator: 'and', conditions: [{ left: '', op: 'eq', right: '' }] }])}>caminho</AddBtn>
        </div>
      );
      break;
    }
    case 'cases': {
      const list = arr<Obj>(v);
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => <Row key={str(o.id)} onRemove={() => put(list.filter((_, j) => j !== i))}><input className={sm} value={str(o.value)} placeholder="valor" onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} /></Row>)}
          <AddBtn disabled={list.length >= FLOW_LIMITS.cases} onClick={() => put([...list, { id: newId('c'), value: '' }])}>caso</AddBtn>
        </div>
      );
      break;
    }
    case 'duration':
      body = <Duration value={(v as Obj) ?? { amount: 1, unit: 'm' }} onChange={put} />;
      break;
    case 'duration_opt':
      body = (
        <div className="grid gap-1.5">
          <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" className="accent-leaf-600" checked={!!v} onChange={(e) => put(e.target.checked ? { amount: 30, unit: 'm' } : null)} /> Limitar o tempo</label>
          {!!v && <Duration value={v as Obj} onChange={put} />}
        </div>
      );
      break;
    case 'keyvalue': case 'mappings': case 'assignments': case 'extract_fields': {
      const list = arr<Obj>(v);
      const [a, b] = f.kind === 'keyvalue' ? ['key', 'value'] : f.kind === 'mappings' ? ['path', 'saveAs'] : f.kind === 'assignments' ? ['name', 'value'] : ['name', 'description'];
      const ph: Record<string, [string, string]> = { keyvalue: ['Cabeçalho', 'valor ou {{variável}}'], mappings: ['caminho no JSON (ex.: data.id)', 'guardar em'], assignments: ['nome_da_variavel', 'valor ou {{variável}}'], extract_fields: ['nome_do_campo', 'o que extrair'] };
      const upd = (i: number, p: Obj) => put(list.map((o, j) => (j === i ? { ...o, ...p } : o)));
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => (
            <Row key={i} onRemove={() => put(list.filter((_, j) => j !== i))}>
              <div className="flex gap-1.5">
                <input className={sm} value={str(o[a])} placeholder={ph[f.kind]![0]} onChange={(e) => upd(i, { [a]: e.target.value })} />
                {(f.kind === 'assignments' || f.kind === 'extract_fields') &&
                  <select className={`${sm} w-24`} value={str(o.type) || 'text'} onChange={(e) => upd(i, { type: e.target.value })}>
                    <option value="text">texto</option><option value="number">número</option><option value="boolean">sim/não</option>{f.kind === 'extract_fields' && <option value="date">data</option>}
                  </select>}
              </div>
              <input className={sm} value={str(o[b])} placeholder={ph[f.kind]![1]} onChange={(e) => upd(i, { [b]: e.target.value })} />
            </Row>
          ))}
          <AddBtn disabled={list.length >= 30} onClick={() => put([...list, f.kind === 'assignments' ? { name: '', value: '', type: 'text' } : f.kind === 'extract_fields' ? { name: '', type: 'text', description: '' } : { [a]: '', [b]: '' }])}>linha</AddBtn>
        </div>
      );
      break;
    }
    case 'weekdays': {
      const days = arr<number>(v);
      body = <div className="flex flex-wrap gap-1">{WEEK.map((d, i) => (
        <button key={d} type="button" onClick={() => put(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}
          className={`rounded-lg px-2 py-1 text-xs font-semibold ${days.includes(i) ? 'bg-leaf-600 text-white' : 'bg-forest-50 text-forest-500'}`}>{d}</button>))}</div>;
      break;
    }
    case 'schedule': {
      const list = arr<Obj>(v);
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => (
            <Row key={i} onRemove={() => put(list.filter((_, j) => j !== i))}>
              <div className="flex gap-1.5">
                <select className={`${sm} w-20`} value={str(o.day)} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, day: Number(e.target.value) } : x)))}>{WEEK.map((d, k) => <option key={d} value={k}>{d}</option>)}</select>
                <input type="time" className={sm} value={str(o.start)} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                <input type="time" className={sm} value={str(o.end)} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
              </div>
            </Row>
          ))}
          <AddBtn disabled={list.length >= 21} onClick={() => put([...list, { day: 1, start: '08:00', end: '18:00' }])}>horário</AddBtn>
        </div>
      );
      break;
    }
    case 'dates':
      body = <textarea className={`${sm} font-mono text-[12px]`} rows={3} placeholder="2026-12-25, 2027-01-01" defaultValue={arr<string>(v).join(', ')} onBlur={(e) => put(e.target.value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean))} />;
      break;
    case 'media': body = ids(opts.media.map((m) => ({ id: m.id, name: `${m.name} (${m.kind})` })), opts.media.length ? 'Escolha o arquivo…' : 'Nenhum arquivo: envie em Funis → Arquivos'); break;
    case 'agent': body = ids(opts.agents, opts.agents.length ? 'Escolha o agente…' : 'Crie um agente em Agentes de IA'); break;
    case 'credential': body = ids(opts.credentials.map((c) => ({ id: c.id, name: `${c.name} (${c.kind})` })), 'Sem credencial'); break;
    case 'webhook': body = ids(opts.webhooks, opts.webhooks.length ? 'Escolha o endereço…' : 'Crie em Credenciais'); break;
    case 'user': body = ids(opts.users); break;
    case 'department': body = ids(opts.departments, opts.departments.length ? 'Escolha o setor…' : 'Crie setores em Configurações'); break;
    case 'stage': body = ids(opts.stages.map((s) => ({ id: s.id, name: `${s.pipeline} · ${s.name}` })), 'Qualquer etapa / escolha…'); break;
    case 'flow': body = ids(opts.flows); break;
    case 'template': {
      const t = opts.templates.find((x) => x.name === v);
      const params = arr<string>(config.params);
      body = (
        <div className="grid gap-1.5">
          {opts.templates.length
            ? <select className={sm} value={str(v)} onChange={(e) => { const x = opts.templates.find((y) => y.name === e.target.value); set({ name: e.target.value, lang: x?.language ?? 'pt_BR', params: Array.from({ length: x?.params ?? 0 }, (_, i) => params[i] ?? '') }); }}>
                <option value="">Escolha o modelo aprovado…</option>
                {opts.templates.map((x) => <option key={`${x.name}-${x.language}`} value={x.name}>{x.name} ({x.language})</option>)}
              </select>
            : <input className={sm} value={str(v)} placeholder="nome_do_modelo (WhatsApp não conectado)" onChange={(e) => put(e.target.value)} />}
          {t && !compact && <p className="whitespace-pre-wrap rounded-lg bg-forest-50 px-2.5 py-2 text-[12px] text-forest-600">{t.body}</p>}
          {!compact && params.map((p, i) => <input key={i} className={sm} value={p} placeholder={`{{${i + 1}}} valor ou {{variável}}`} onChange={(e) => set({ params: params.map((x, j) => (j === i ? e.target.value : x)) })} />)}
        </div>
      );
      break;
    }
    case 'order_items': {
      const list = arr<Obj>(v);
      body = (
        <div className="grid gap-1.5">
          {list.map((o, i) => (
            <Row key={i} onRemove={() => put(list.filter((_, j) => j !== i))}>
              <div className="flex gap-1.5">
                <select className={sm} value={str(o.productId ?? o.kitId)} onChange={(e) => { const p = opts.products.find((x) => x.id === e.target.value); put(list.map((x, j) => (j === i ? { ...x, productId: p?.kind === 'product' ? p.id : null, kitId: p?.kind === 'kit' ? p.id : null } : x))); }}>
                  <option value="">Produto ou kit…</option>
                  {opts.products.map((p) => <option key={p.id} value={p.id}>{p.kind === 'kit' ? 'Kit · ' : ''}{p.name}</option>)}
                </select>
                <input type="number" min={1} max={100} className={`${sm} w-16`} value={str(o.quantity ?? 1)} onChange={(e) => put(list.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x)))} />
              </div>
            </Row>
          ))}
          <AddBtn disabled={list.length >= 20} onClick={() => put([...list, { productId: null, kitId: null, quantity: 1 }])}>item</AddBtn>
        </div>
      );
      break;
    }
    default: body = null;
  }
  return (
    <div className="grid gap-1">
      <span className="text-[12px] font-semibold text-forest-700">{f.label}{f.required && <span className="text-leaf-600"> *</span>}</span>
      {body}
      {f.help && f.kind !== 'toggle' && !compact && <span className="text-[11.5px] leading-snug text-forest-400">{f.help}</span>}
    </div>
  );
}
