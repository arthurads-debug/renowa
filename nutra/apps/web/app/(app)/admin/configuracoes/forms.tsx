'use client';
import { useActionState } from 'react';
import { addOperation, saveOrg, toggleOperation } from './actions';

const Msg = ({ s }: { s: { ok: boolean; message: string } | null }) => s && <span role="status" className={`text-xs ${s.ok ? 'text-brand-700' : 'text-red-600'}`}>{s.message}</span>;

export function OrgForm({ name, timezone }: { name: string; timezone: string }) {
  const [s, a, p] = useActionState(saveOrg, null);
  return (
    <form action={a} className="grid gap-3 sm:grid-cols-2">
      <div><label className="label" htmlFor="name">Nome</label><input className="input" id="name" name="name" defaultValue={name} required /></div>
      <div><label className="label" htmlFor="timezone">Fuso horário</label><input className="input" id="timezone" name="timezone" defaultValue={timezone} required /></div>
      <div className="flex items-center gap-2"><button className="btn" disabled={p}>Salvar</button><Msg s={s} /></div>
    </form>
  );
}
export function NewOperation() {
  const [s, a, p] = useActionState(addOperation, null);
  return (
    <form action={a} className="flex flex-wrap items-end gap-2">
      <div><label className="label" htmlFor="op-name">Nome</label><input className="input" id="op-name" name="name" required /></div>
      <div><label className="label" htmlFor="op-slug">Identificador</label><input className="input" id="op-slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></div>
      <button className="btn" disabled={p}>Criar operação</button><Msg s={s} />
    </form>
  );
}
export function ToggleOperation({ id, active }: { id: string; active: boolean }) {
  const [s, a, p] = useActionState(toggleOperation, null);
  return (
    <form action={a} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="active" value={String(!active)} />
      <button className="btn-secondary px-2 py-1 text-xs" disabled={p}>{active ? 'Desativar' : 'Ativar'}</button><Msg s={s} />
    </form>
  );
}
