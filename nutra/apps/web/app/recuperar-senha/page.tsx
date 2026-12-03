import Link from 'next/link';
import { Stage } from '@/components/brand/stage';
import { ResetRequestForm } from './form';

export const metadata = { title: 'Recuperar senha' };

export default function Page() {
  return (
    <Stage>
      <div className="reveal glass-dark w-full max-w-md p-7 sm:p-9" style={{ '--i': 1 } as React.CSSProperties}>
        <p className="page-eyebrow !text-lime-300/80">Acesso</p>
        <h1 className="mt-2 text-2xl font-bold" style={{ fontStretch: '112%' }}>Recuperar senha</h1>
        <p className="mb-6 mt-2 text-sm leading-relaxed text-white/55">Informe o e-mail da sua conta. Você vai receber um link para criar uma nova senha.</p>
        <ResetRequestForm />
        <Link href="/login" className="mt-6 inline-block text-sm text-lime-300/80 hover:text-lime-200">← Voltar para o login</Link>
      </div>
    </Stage>
  );
}
