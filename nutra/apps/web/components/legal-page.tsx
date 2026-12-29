import Link from 'next/link';
import { NutraLogo } from '@/components/brand/logo';

/** Moldura das páginas públicas (Privacidade, Exclusão de dados): sem login, texto legível. */
export const LEGAL_CONTACT = 'arthurhenrique0245@gmail.com';
export const LEGAL_UPDATED = '06/12/2026';

export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gradient-to-b from-lime-50 via-white to-white text-forest-900">
      <header className="border-b border-forest-100">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
          <Link href="/login"><NutraLogo size={28} /></Link>
          <nav className="flex gap-4 whitespace-nowrap text-sm text-forest-700">
            <Link href="/privacidade" className="hover:underline">Privacidade</Link>
            <Link href="/exclusao-de-dados" className="hover:underline">Exclusão de dados</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10">
        <h1 className="text-3xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-forest-600">Nutra, plataforma da Renowa · atualizado em {LEGAL_UPDATED}</p>
        <div className="legal mt-8 space-y-6 text-[15px] leading-relaxed text-forest-800 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-forest-900 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5 [&_a]:font-medium [&_a]:underline">
          {children}
        </div>
      </main>
    </div>
  );
}
