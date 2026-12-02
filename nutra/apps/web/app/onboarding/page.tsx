import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { OnboardingForm } from './form';

export const dynamic = 'force-dynamic';

export default async function Page() {
  if (!(await currentUser())) redirect('/login');
  return (
    <main className="mx-auto max-w-md p-8"><div className="card">
      <h1 className="text-lg font-semibold text-brand-800">Criar organização</h1>
      <p className="mb-4 mt-1 text-sm text-slate-600">Você ainda não participa de nenhuma organização. Crie a sua (você será o proprietário) ou peça a um administrador para adicionar seu e-mail.</p>
      <OnboardingForm />
    </div></main>
  );
}
