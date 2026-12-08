import type { Tx } from '@nutra/database';
import { geoAddressPending, geoAddressSave, geoCityGet, geoCitySave, geoPending, geoZipSave } from '@nutra/domain';
import { geo } from '@nutra/integrations';

/**
 * Localiza os CEPs dos pedidos enviados (mapa de vendas), fora das transações:
 * 1) BrasilAPI: ponto do endereço + código IBGE do município;
 * 2) sem ponto: centro oficial do município (IBGE), guardado por cidade;
 * 3) BrasilAPI sem o CEP: ViaCEP para o município; ainda sem: o nome da cidade do pedido na lista do IBGE.
 * Poucos por rodada e um por vez, para não sobrecarregar os serviços públicos; o que falha volta mais tarde.
 */
export type ServiceRun = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

export async function geocodePending(run: ServiceRun, limit = 15, f: typeof fetch = fetch, budgetMs = 20_000): Promise<{ located: number; failed: number }> {
  const pending = await run((tx) => geoPending(tx, limit));
  const ufCities = new Map<string, Map<string, string>>();
  const out = { located: 0, failed: 0 };

  const cityPoint = async (code: string, name: string, state: string) => {
    const cached = await run((tx) => geoCityGet(tx, code));
    if (cached) return cached;
    const c = await geo.ibgeCentroid(code, f);
    if (c) await run((tx) => geoCitySave(tx, { code, name: name || code, state, lat: c.lat, lng: c.lng }));
    return c;
  };

  const deadline = Date.now() + budgetMs;  // a rotina inteira tem 60 s; o resto fica para o próximo minuto
  for (const p of pending) {
    if (Date.now() > deadline) break;
    let info: geo.CepInfo | null = null; let error: string | null = null;
    try {
      info = await geo.brasilApiCep(p.zip, f);
      if (!info || !info.ibge) info = (await geo.viaCep(p.zip, f)) ?? info;
      const uf = (info?.state ?? p.state ?? '').toUpperCase();
      let code = info?.ibge ?? null;
      if (!code && p.city && /^[A-Z]{2}$/.test(uf)) {
        if (!ufCities.has(uf)) ufCities.set(uf, await geo.ibgeCitiesOf(uf, f));
        code = ufCities.get(uf)!.get(geo.normalizeCity(p.city)) ?? null;
      }
      if (info?.lat != null && info.lng != null) {
        await run((tx) => geoZipSave(tx, { zip: p.zip, lat: info!.lat, lng: info!.lng, precision: 'cep', ibge: code, source: 'brasilapi', error: null }));
        out.located++; continue;
      }
      if (code) {
        const c = await cityPoint(code, info?.city ?? p.city ?? '', uf);
        if (c) {
          await run((tx) => geoZipSave(tx, { zip: p.zip, lat: c.lat, lng: c.lng, precision: 'city', ibge: code, source: 'ibge', error: null }));
          out.located++; continue;
        }
      }
      error = 'CEP e cidade não encontrados';
    } catch (e) {
      error = (e as Error).message.slice(0, 200);
    }
    await run((tx) => geoZipSave(tx, { zip: p.zip, lat: null, lng: null, precision: null, ibge: null, source: null, error }));
    out.failed++;
  }
  return out;
}

/**
 * Endereço completo → ponto na rua (Nominatim/OpenStreetMap). O banco limita a 3 consultas por minuto para o sistema
 * inteiro e devolve primeiro as organizações reais; aqui vão em fila, com mais de 1 s entre elas. Se o serviço pedir
 * para parar (429/403/503), a rodada termina sem contar tentativa.
 */
export async function geocodeAddresses(run: ServiceRun, f: typeof fetch = fetch, gapMs = 1_100): Promise<{ located: number; missed: number }> {
  const pending = await run((tx) => geoAddressPending(tx, 3));
  const out = { located: 0, missed: 0 };
  for (const [i, a] of pending.entries()) {
    if (i > 0 && gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
    const ref = a.refLat !== null && a.refLng !== null ? { lat: a.refLat, lng: a.refLng } : null;
    try {
      const hit = await geo.nominatimAddress({ street: a.street, number: a.number, city: a.city, state: a.state, ref }, f);
      await run((tx) => geoAddressSave(tx, { key: a.key, lat: hit?.lat ?? null, lng: hit?.lng ?? null, precision: hit?.precision ?? null, error: hit ? null : 'endereço não encontrado na rua' }));
      if (hit) out.located++; else out.missed++;
    } catch (e) {
      if (e instanceof geo.GeocoderBusy) break;
      await run((tx) => geoAddressSave(tx, { key: a.key, lat: null, lng: null, precision: null, error: (e as Error).message.slice(0, 200) }));
      out.missed++;
    }
  }
  return out;
}
