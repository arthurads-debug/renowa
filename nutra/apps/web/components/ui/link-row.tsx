'use client';
import { useRouter } from 'next/navigation';

/** Linha de tabela que abre a página ao clicar em qualquer ponto. O link dentro dela continua valendo para teclado e leitor de tela. */
export function LinkRow({ href, children }: { href: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <tr className="cursor-pointer hover:bg-forest-50" onClick={(e) => {
      if ((e.target as HTMLElement).closest('a,button,input,select,label') || e.metaKey || e.ctrlKey || window.getSelection()?.toString()) return;
      router.push(href);
    }}>{children}</tr>
  );
}
