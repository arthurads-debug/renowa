/**
 * CEP → ponto no mapa, só com serviços públicos brasileiros, sem chave. Documentação lida em 2026-12-08 (ver INTEGRATIONS.md):
 * - BrasilAPI CEP v2: GET https://brasilapi.com.br/api/cep/v2/{cep} → { cep, state, city, ibge: { city, state },
 *   location: { type: "Point", coordinates: { longitude, latitude } } }. As coordenadas vêm como TEXTO e ficam null
 *   quando a BrasilAPI não acha o ponto (fonte: lib/fetchGeocoordinateFromBrazilLocation.js do repositório oficial).
 * - ViaCEP: GET https://viacep.com.br/ws/{cep}/json/ → { localidade, uf, ibge (texto, 7 dígitos) }; CEP inexistente traz
 *   "erro": true; formato inválido = HTTP 400. Uso massivo pode bloquear: só usamos de reserva.
 * - IBGE malhas v3: GET https://servicodados.ibge.gov.br/api/v3/malhas/municipios/{id}/metadados →
 *   [{ id, centroide: { longitude, latitude } }] (números).
 * - IBGE localidades v1: GET https://servicodados.ibge.gov.br/api/v1/localidades/estados/{UF}/municipios → [{ id (número), nome }].
 * O OpenStreetMap (Nominatim) NÃO é usado: a política dele desencoraja consultas periódicas de aplicativos.
 */
type Fetch = typeof fetch;
const UA = { 'User-Agent': 'Nutra/1.0 (mapa de vendas)', Accept: 'application/json' };
const TIMEOUT = 8_000;

export interface CepInfo { lat: number | null; lng: number | null; ibge: string | null; city: string | null; state: string | null; source: 'brasilapi' | 'viacep' }

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
/** Ponto dentro do território brasileiro (com folga): descarta coordenadas trocadas ou absurdas. */
export const insideBrazil = (lat: number, lng: number) => lat >= -34.5 && lat <= 6 && lng >= -74.5 && lng <= -28.5;

async function getJson(f: Fetch, url: string): Promise<{ status: number; body: unknown }> {
  const res = await f(url, { headers: UA, signal: AbortSignal.timeout(TIMEOUT) });
  let body: unknown = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

/** BrasilAPI v2. null = CEP não encontrado; erro = serviço fora. */
export async function brasilApiCep(cep: string, f: Fetch = fetch): Promise<CepInfo | null> {
  const { status, body } = await getJson(f, `https://brasilapi.com.br/api/cep/v2/${cep}`);
  if (status === 404) return null;
  if (status !== 200 || !body || typeof body !== 'object') throw new Error(`BrasilAPI respondeu ${status}`);
  const b = body as { city?: string; state?: string; ibge?: { city?: string }; location?: { coordinates?: { latitude?: unknown; longitude?: unknown } } };
  let lat = num(b.location?.coordinates?.latitude); let lng = num(b.location?.coordinates?.longitude);
  if (lat === null || lng === null || !insideBrazil(lat, lng)) { lat = null; lng = null; }
  const ibge = typeof b.ibge?.city === 'string' && /^\d{7}$/.test(b.ibge.city) ? b.ibge.city : null;
  return { lat, lng, ibge, city: b.city ?? null, state: b.state ?? null, source: 'brasilapi' };
}

/** ViaCEP (reserva): só o município (sem coordenadas). */
export async function viaCep(cep: string, f: Fetch = fetch): Promise<CepInfo | null> {
  const { status, body } = await getJson(f, `https://viacep.com.br/ws/${cep}/json/`);
  if (status === 400) return null;
  if (status !== 200 || !body || typeof body !== 'object') throw new Error(`ViaCEP respondeu ${status}`);
  const b = body as { erro?: unknown; ibge?: string; localidade?: string; uf?: string };
  if (b.erro === true || b.erro === 'true') return null;
  const ibge = typeof b.ibge === 'string' && /^\d{7}$/.test(b.ibge) ? b.ibge : null;
  return { lat: null, lng: null, ibge, city: b.localidade ?? null, state: b.uf ?? null, source: 'viacep' };
}

/** Centroide oficial do município (IBGE). */
export async function ibgeCentroid(code: string, f: Fetch = fetch): Promise<{ lat: number; lng: number } | null> {
  if (!/^\d{7}$/.test(code)) return null;
  const { status, body } = await getJson(f, `https://servicodados.ibge.gov.br/api/v3/malhas/municipios/${code}/metadados`);
  if (status === 404) return null;
  if (status !== 200 || !Array.isArray(body)) throw new Error(`IBGE respondeu ${status}`);
  const c = (body[0] as { centroide?: { latitude?: unknown; longitude?: unknown } } | undefined)?.centroide;
  const lat = num(c?.latitude); const lng = num(c?.longitude);
  return lat !== null && lng !== null && insideBrazil(lat, lng) ? { lat, lng } : null;
}

/** Nome sem acento, minúsculo e sem pontuação, para casar "São Paulo" com "sao paulo". */
export const normalizeCity = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Municípios de uma UF (IBGE): nome normalizado → código. */
export async function ibgeCitiesOf(uf: string, f: Fetch = fetch): Promise<Map<string, string>> {
  if (!/^[A-Z]{2}$/.test(uf)) return new Map();
  const { status, body } = await getJson(f, `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`);
  if (status !== 200 || !Array.isArray(body)) throw new Error(`IBGE respondeu ${status}`);
  const out = new Map<string, string>();
  for (const m of body as { id?: unknown; nome?: unknown }[]) {
    const id = String(m.id ?? ''); if (/^\d{7}$/.test(id) && typeof m.nome === 'string') out.set(normalizeCity(m.nome), id);
  }
  return out;
}
