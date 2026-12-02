import Link from 'next/link';
export default function Page() {
  return (
    <main className="mx-auto max-w-md p-8"><div className="card">
      <h1 className="text-lg font-semibold">Sem permissão</h1>
      <p className="mt-2 text-sm text-slate-600">Seu cargo nesta organização não dá acesso a esta área. Fale com um administrador.</p>
      <Link className="btn-secondary mt-4" href="/">Voltar ao início</Link>
    </div></main>
  );
}
