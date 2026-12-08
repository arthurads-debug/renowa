import { redirect } from 'next/navigation';
import { Stage } from '@/components/brand/stage';
import { currentUser } from '@/lib/session';
import { OnboardingForm } from './form';
import { DemoButton } from '@/components/demo';
import { createDemoAction } from '../(app)/actions';
import { signOut } from '../login/actions';
import { getDb, withUser } from '@nutra/database';
import { canCreateOrganization } from '@nutra/domain';
import Link from 'next/link';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Criar organização' };

export default async function Page() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const canCreate = await withUser(getDb(), user.id, (tx) => canCreateOrganization(tx));
  if (!canCreate) return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-md p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-lime-300/80">Conta de vendedor</p>
        <h1 className="mt-2 text-2xl font-bold" style={{ fontStretch: '112%' }}>Aguardando liberação</h1>
        <p className="mb-6 mt-2 text-sm leading-relaxed text-white/55">
          Sua conta foi criada como vendedor. Peça ao proprietário para convidar o e-mail <strong className="text-white/85">{user.email}</strong> em
          Permissões. Assim que ele liberar, é só atualizar esta página.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/" className="btn">Já fui liberado, entrar</Link>
          <form action={signOut}><button className="rounded-xl border border-white/15 px-4 py-2 text-sm font-semibold text-white/70 transition hover:bg-white/5">Sair</button></form>
        </div>
      </div>
    </Stage>
  );
  return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-md p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-lime-300/80">Primeiro passo</p>
        <h1 className="mt-2 text-2xl font-bold" style={{ fontStretch: '112%' }}>Criar organização</h1>
        <p className="mb-6 mt-2 text-sm leading-relaxed text-white/55">Você ainda não participa de nenhuma organização. Crie uma nova organização (você será o proprietário dela).</p>
        <OnboardingForm />
        <div className="mt-6 border-t border-white/10 pt-5 text-center">
          <p className="mb-2 text-xs text-white/45">Quer ver antes como fica com a operação rodando?</p>
          <DemoButton action={createDemoAction} className="inline-flex items-center gap-2 rounded-xl border border-lime-300/40 px-4 py-2 text-sm font-semibold text-lime-200 transition hover:bg-lime-300/10" />
        </div>
      </div>
    </Stage>
  );
}
