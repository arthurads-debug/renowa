import Link from 'next/link';
import { Stage } from '@/components/brand/stage';
import { Icon } from '@/components/ui/icons';

export const metadata = { title: 'Sem permissão' };

export default function Page() {
  return (
    <Stage scene={false}>
      <div className="reveal glass-dark w-full max-w-md p-8 text-center" style={{ '--i': 1 } as React.CSSProperties}>
        <span className="mx-auto grid h-14 w-14 animate-floaty place-items-center rounded-2xl bg-lime-300/10 text-lime-300 ring-1 ring-lime-300/20"><Icon name="lock" className="h-6 w-6" /></span>
        <h1 className="mt-5 text-2xl font-bold" style={{ fontStretch: '112%' }}>Sem permissão</h1>
        <p className="mt-2 text-sm text-white/55">Seu cargo nesta organização não dá acesso a esta área. Fale com um administrador.</p>
        <Link className="btn mt-6" href="/">Voltar ao início</Link>
      </div>
    </Stage>
  );
}
