'use client';
import { useActionState, useState } from 'react';
import { addMemberAction, changeRoleAction, firstPasswordAction, revokeInvitationAction, statusAction } from './actions';

type RoleOpt = { key: string; name: string };
const Msg = ({ s }: { s: { ok: boolean; message: string } | null }) => s && <span role="status" className={`text-xs ${s.ok ? 'text-brand-700' : 'text-red-600'}`}>{s.message}</span>;

export function AddMember({ roles }: { roles: RoleOpt[] }) {
  const [s, a, p] = useActionState(addMemberAction, null);
  return (
    <form action={a} className="flex flex-wrap items-end gap-2">
      <div className="min-w-64 flex-1"><label className="label" htmlFor="email">E-mail (com ou sem conta no Nutra)</label><input className="input" id="email" name="email" type="email" required /></div>
      <div><label className="label" htmlFor="role">Cargo</label><select className="input" id="role" name="role" defaultValue={roles.some((r) => r.key === 'seller') ? 'seller' : undefined}>{roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></div>
      <button className="btn" disabled={p}>Convidar</button><Msg s={s} />
    </form>
  );
}

/** Quem nunca entrou e ainda não tem senha: o proprietário define a primeira e a pessoa entra só com e-mail e senha. */
export function FirstPasswords({ people }: { people: { id: string; name: string | null; email: string; defined: boolean }[] }) {
  const [s, a, p] = useActionState(firstPasswordAction, null);
  const [show, setShow] = useState(false);
  if (!people.length && !s) return null;
  return (
    <div className="card">
      <h2 className="mb-1 text-lg font-bold text-forest-900">Definir a primeira senha</h2>
      {people.length > 0 && <p className="mb-3 text-sm text-forest-400">Escolha a senha e passe para a pessoa: ela entra só com o e-mail e a senha, sem link. Você pode corrigir até o primeiro acesso; depois, só ela troca.</p>}
      <div className="space-y-3">{people.map((m) => (
        <form key={m.id} action={a} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="membershipId" value={m.id} />
          {/* E-mail da pessoa como usuário: sem ele o navegador ofereceria trocar a senha salva do próprio proprietário */}
          <input type="text" name="username" autoComplete="username" value={m.email} readOnly tabIndex={-1} aria-hidden className="sr-only" />
          <div className="min-w-64 flex-1"><label className="label" htmlFor={`senha-${m.id}`}>{m.defined ? 'Nova senha' : 'Senha'} de {m.name ? `${m.name} (${m.email})` : m.email}</label>
            <input className="input" id={`senha-${m.id}`} name="password" type={show ? 'text' : 'password'} minLength={8} maxLength={72} autoComplete="new-password" spellCheck={false} autoCapitalize="none" autoCorrect="off"
              placeholder={m.defined ? 'já definida; aguardando o primeiro acesso' : 'mínimo 8 caracteres'} required /></div>
          <button type="button" className="btn-secondary" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Ocultar' : 'Mostrar'}</button>
          <button className="btn" disabled={p}>{m.defined ? 'Trocar senha' : 'Definir senha'}</button>
        </form>))}
      </div>
      <div className="mt-2"><Msg s={s} /></div>
    </div>
  );
}

export function MemberRow({ membershipId, role, status, roles, editable }: { membershipId: string; role: string; status: string; roles: RoleOpt[]; editable: boolean }) {
  const [rs, ra, rp] = useActionState(changeRoleAction, null);
  const [ss, sa, sp] = useActionState(statusAction, null);
  if (!editable) return <span className="text-xs text-forest-300">—</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={ra} className="flex gap-1">
        <input type="hidden" name="membershipId" value={membershipId} />
        <select name="role" defaultValue={role} className="input py-1 text-xs" aria-label="Cargo">{roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select>
        <button className="btn-secondary px-2 py-1 text-xs" disabled={rp}>Salvar</button>
      </form>
      <form action={sa}>
        <input type="hidden" name="membershipId" value={membershipId} />
        <input type="hidden" name="status" value={status === 'active' ? 'suspended' : 'active'} />
        <button className="btn-secondary px-2 py-1 text-xs" disabled={sp}>{status === 'active' ? 'Suspender' : 'Reativar'}</button>
      </form>
      <Msg s={rs ?? ss} />
    </div>
  );
}

export function RevokeInvitation({ id }: { id: string }) {
  const [s, a, p] = useActionState(revokeInvitationAction, null);
  return (
    <form action={a} className="flex items-center gap-2" onSubmit={(e) => { if (!window.confirm('Cancelar este convite?')) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <button className="btn-secondary px-2 py-1 text-xs" disabled={p}>Cancelar convite</button><Msg s={s} />
    </form>
  );
}
