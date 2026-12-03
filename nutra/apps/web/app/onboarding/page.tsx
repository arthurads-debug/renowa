import { redirect } from 'next/navigation';
import { Stage } from '@/components/brand/stage';
import { currentUser } from '@/lib/session';
import { OnboardingForm } from './form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Criar organização' };

export default async function Page() {
  if (!(await currentUser())) redirect('/login');
  return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-md p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-lime-300/80">Primeiro passo</p>
        <h1 className="mt-2 text-2xl font-bold" style={{ fontStretch: '112%' }}>Criar organização</h1>
        <p className="mb-6 mt-2 text-sm leading-relaxed text-white/55">Você ainda não participa de nenhuma organização. Crie a sua (você será o proprietário) ou peça a um administrador para adicionar seu e-mail.</p>
        <OnboardingForm />
      </div>
    </Stage>
  );
}
