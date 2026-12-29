import { myProfile } from '@nutra/domain';
import { formatPhoneBR, ROLES } from '@nutra/shared';
import { ActionForm } from '@/components/ui/action-form';
import { Avatar } from '@/components/ui/avatar';
import { PageHeader } from '@/components/ui/page-header';
import { appContext, asCurrentUser } from '@/lib/session';
import { changePasswordAction } from './actions';
import { DataForm } from './data-form';
import { PhotoPicker } from './photo-picker';

export const metadata = { title: 'Meu perfil' };

/** Perfil da própria pessoa: qualquer cargo abre; cada um edita só o seu. */
export default async function Page() {
  const ctx = await appContext();
  const me = await asCurrentUser((tx) => myProfile(tx, ctx.org.organizationId));
  const role = ROLES[ctx.org.role].name;
  return (
    <div className="max-w-[980px] space-y-4 lg:space-y-6">
      <PageHeader eyebrow="Sua conta" title="Meu perfil" />
      <section className="card-dark !rounded-[26px] !p-6" aria-label="Foto e nome">
        <PhotoPicker hasPhoto={me.photo !== null}
          avatar={<Avatar userId={ctx.user.id} name={me.name} email={ctx.user.email} photo={me.photo} className="h-28 w-28 rounded-[30px] text-3xl" />}>
          <p className="break-words text-[26px] font-extrabold leading-[1.1] tracking-tight text-white">{me.name ?? 'Como você se chama?'}</p>
          <p className="mt-1.5 text-sm text-[#B9D0C4]">{role} · {ctx.org.organizationName}</p>
        </PhotoPicker>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-4 text-lg font-bold text-forest-900">Seus dados</h2>
          <DataForm name={me.name ?? ''} whatsapp={formatPhoneBR(me.whatsapp)} />
        </section>
        <section className="card">
          <h2 className="mb-4 text-lg font-bold text-forest-900">Acesso</h2>
          <dl className="space-y-4">
            <div><dt className="label !mb-0.5">E-mail de entrada</dt><dd className="break-all font-semibold text-forest-900">{ctx.user.email}</dd></div>
            <div><dt className="label !mb-0.5">Cargo</dt><dd className="font-semibold text-forest-900">{role}</dd>
              <dd className="mt-1 text-xs text-forest-500">Quem muda o cargo é o proprietário, em Permissões.</dd></div>
          </dl>
          <details className="mt-5">
            <summary className="btn-secondary cursor-pointer list-none [&::-webkit-details-marker]:hidden">Trocar senha</summary>
            <ActionForm action={changePasswordAction} submit="Salvar nova senha" className="mt-4 space-y-4" reset>
              <input type="text" name="username" autoComplete="username" value={ctx.user.email} readOnly tabIndex={-1} aria-hidden className="sr-only" />
              <div><label className="label" htmlFor="current">Senha atual</label><input className="input" id="current" name="current" type="password" autoComplete="current-password" required /></div>
              <div><label className="label" htmlFor="next">Nova senha</label><input className="input" id="next" name="next" type="password" minLength={8} maxLength={72} autoComplete="new-password" placeholder="mínimo 8 caracteres" required /></div>
              <div><label className="label" htmlFor="confirm">Repita a nova senha</label><input className="input" id="confirm" name="confirm" type="password" minLength={8} maxLength={72} autoComplete="new-password" required /></div>
              <p className="text-xs text-forest-500">Os outros aparelhos onde você está conectado vão pedir a senha nova.</p>
            </ActionForm>
          </details>
        </section>
      </div>
    </div>
  );
}
