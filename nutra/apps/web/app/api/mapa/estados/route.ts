export const runtime = 'nodejs';
export const revalidate = 2592000; // 30 dias: divisas dos estados quase nunca mudam

const IBGE = 'https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/json&intrarregiao=UF&qualidade=minima';

/**
 * Divisas dos estados (TopoJSON oficial do IBGE, objeto "BRUF", propriedade "codarea" = código da UF), lido no servidor
 * e guardado em cache. Dado público; se o IBGE estiver fora, o globo segue sem as divisas.
 */
export async function GET() {
  try {
    const res = await fetch(IBGE, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000), next: { revalidate } });
    if (!res.ok) return Response.json({ error: 'IBGE indisponível' }, { status: 502 });
    const body = await res.json() as { type?: string; objects?: Record<string, unknown> };
    if (body.type !== 'Topology' || !body.objects?.BRUF) return Response.json({ error: 'resposta inesperada do IBGE' }, { status: 502 });
    return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400' } });
  } catch {
    return Response.json({ error: 'IBGE indisponível' }, { status: 502 });
  }
}
