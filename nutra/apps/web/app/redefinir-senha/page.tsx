import { redirect } from 'next/navigation';
import { Stage } from '@/components/brand/stage';
import { currentUser } from '@/lib/session';
import { NewPasswordForm } from './form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nova senha' };

export default async function Page() {
  const user = await currentUser();
  if (!user) redirect('/login?erro=link');
  return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-md p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-lime-300/80">Acesso</p>
        <h1 className="mt-2 text-2xl font-bold" style={{ fontStretch: '112%' }}>Criar nova senha</h1>
        <p className="mb-6 mt-2 text-sm leading-relaxed text-white/55">Conta {user.email}</p>
        <NewPasswordForm />
      </div>
    </Stage>
  );
}
