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
 * - Nominatim (OpenStreetMap), busca estruturada: GET https://nominatim.openstreetmap.org/search?street=<número rua>&city=&state=
 *   &countrycodes=br&format=jsonv2&limit=1 → [{ lat, lon (texto), category, type, addresstype, importance }]
 *   (jsonv2 usa "category" no lugar de "class"; numa rua, addresstype vem com o tipo dela: primary, residential, road...).
 *   Política de uso (operations.osmfoundation.org/policies/nominatim): User-Agent que identifique o aplicativo, resultado
 *   guardado do nosso lado, uma thread numa máquina só e, para rotina em intervalo regular, no máximo 4 consultas por minuto;
 *   atribuição "© OpenStreetMap"; trocar de serviço se pedirem (NOMINATIM_URL=off desliga). Usamos no máximo 3 por minuto.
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

const UF_NAME: Record<string, string> = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo',
  GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',
  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima',
  SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',
};
const NOMINATIM_UA = { 'User-Agent': 'RenowaNutra/1.0 (mapa de vendas; https://renowa-theta.vercel.app/nutra)', Accept: 'application/json', 'Accept-Language': 'pt-BR' };

/** Distância aproximada em km (suficiente para descartar resultado em outra cidade). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180; const dLat = (b.lat - a.lat) * rad; const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export class GeocoderBusy extends Error {}

/**
 * Ponto de um endereço na rua. 'address' = o imóvel/número; 'street' = a rua. Resultado só de cidade/bairro é descartado
 * (o CEP já dá isso). `ref` (ponto do CEP ou da cidade) descarta homônimos em outra cidade (mais de 40 km).
 * 429/403/503 = serviço pedindo para parar: lança GeocoderBusy e a rotina tenta no próximo minuto.
 */
export async function nominatimAddress(
  a: { street: string; number: string | null; city: string | null; state: string | null; ref?: { lat: number; lng: number } | null },
  f: Fetch = fetch, base = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
): Promise<{ lat: number; lng: number; precision: 'address' | 'street' } | null> {
  if (base === 'off') throw new GeocoderBusy('Nominatim desligado (NOMINATIM_URL=off)');
  const q = new URLSearchParams({ street: [a.number, a.street].filter(Boolean).join(' '), countrycodes: 'br', format: 'jsonv2', limit: '1' });
  if (a.city) q.set('city', a.city);
  const uf = (a.state ?? '').toUpperCase(); if (UF_NAME[uf]) q.set('state', UF_NAME[uf]);
  const res = await f(`${base.replace(/\/$/, '')}/search?${q}`, { headers: NOMINATIM_UA, signal: AbortSignal.timeout(TIMEOUT) });
  if (res.status === 429 || res.status === 403 || res.status === 503) throw new GeocoderBusy(`Nominatim respondeu ${res.status}`);
  if (res.status !== 200) throw new Error(`Nominatim respondeu ${res.status}`);
  const body = (await res.json().catch(() => null)) as { lat?: unknown; lon?: unknown; category?: unknown; class?: unknown; type?: unknown; addresstype?: unknown }[] | null;
  const r = Array.isArray(body) ? body[0] : undefined; if (!r) return null;
  const lat = num(r.lat); const lng = num(r.lon);
  if (lat === null || lng === null || !insideBrazil(lat, lng)) return null;
  if (a.ref && distanceKm(a.ref, { lat, lng }) > 40) return null;
  const kind = String(r.addresstype ?? ''); const cls = String(r.category ?? r.class ?? ''); // jsonv2 chama de "category" o que o json antigo chama de "class"
  const type = String(r.type ?? '');
  const precision = ['building', 'house', 'amenity', 'shop', 'office'].includes(kind) || cls === 'building' || type === 'house' ? 'address'
    : kind === 'road' || cls === 'highway' ? 'street' : null;
  return precision ? { lat, lng, precision } : null;
}
