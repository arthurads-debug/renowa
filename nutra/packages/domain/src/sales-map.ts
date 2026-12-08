import type { Tx } from '@nutra/database';
import { periodInput } from '@nutra/validation';
import { DomainError, guard } from './errors';
import { requirePermission } from './access';

/**
 * Mapa de vendas: pedidos enviados, agrupados pelo ponto do CEP de entrega (ou pelo centro da cidade),
 * com quantos foram entregues, estão a caminho ou frustraram. Só números por local, nenhum dado do cliente.
 */
export interface MapCounts { orders: number; delivered: number; transit: number; frustrated: number }
export interface MapPoint extends MapCounts {
  lat: number; lng: number; precision: 'cep' | 'city'; city: string; state: string;
  cents: number; receivedCents: number; frustratedCents: number;
}
export interface MapPlace extends MapCounts { city: string; state: string; cents: number; frustratedCents: number }
export interface SalesMap {
  from: string; to: string;
  totals: MapCounts & { cents: number; frustratedCents: number; located: number; pending: number; unlocatable: number };
  points: MapPoint[]; cities: MapPlace[]; states: (MapCounts & { state: string; cents: number })[];
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const counts = (r: Record<string, unknown>): MapCounts => ({ orders: n(r.orders), delivered: n(r.delivered), transit: n(r.transit), frustrated: n(r.frustrated) });

export async function salesMap(tx: Tx, org: string, raw: unknown): Promise<SalesMap> {
  const p = periodInput.safeParse(raw);
  if (!p.success) throw new DomainError('invalid', 'período inválido');
  await requirePermission(tx, org, 'reports.read');
  const r = (await guard(tx.query<{ m: Record<string, unknown> }>('select public.sales_map($1,$2,$3) as m', [org, p.data.from, p.data.to]))).rows[0]!.m;
  const t = (r.totals ?? {}) as Record<string, unknown>;
  return {
    from: p.data.from, to: p.data.to,
    totals: { ...counts(t), cents: n(t.cents), frustratedCents: n(t.frustrated_cents), located: n(t.located), pending: n(t.pending), unlocatable: n(t.unlocatable) },
    points: ((r.points ?? []) as Record<string, unknown>[]).map((x) => ({
      ...counts(x), lat: n(x.lat), lng: n(x.lng), precision: x.precision === 'cep' ? 'cep' : 'city',
      city: String(x.city ?? '—'), state: String(x.state ?? '—'), cents: n(x.cents), receivedCents: n(x.received_cents), frustratedCents: n(x.frustrated_cents),
    })),
    cities: ((r.cities ?? []) as Record<string, unknown>[]).map((x) => ({ ...counts(x), city: String(x.city), state: String(x.state), cents: n(x.cents), frustratedCents: n(x.frustrated_cents) })),
    states: ((r.states ?? []) as Record<string, unknown>[]).map((x) => ({ ...counts(x), state: String(x.state), cents: n(x.cents) })),
  };
}

// ---------------------------------------------------------------------
// Somente serviço: preenchimento do cache CEP → ponto (rotina do outbox)
// ---------------------------------------------------------------------
export async function geoPending(tx: Tx, limit = 20): Promise<{ zip: string; city: string | null; state: string | null }[]> {
  const { rows } = await guard(tx.query('select * from public.geo_pending($1)', [limit]));
  return rows.map((r) => ({ zip: r.zip as string, city: (r.city as string | null) ?? null, state: (r.state as string | null) ?? null }));
}
export async function geoCityGet(tx: Tx, code: string): Promise<{ lat: number; lng: number } | null> {
  const { rows } = await guard(tx.query('select * from public.geo_city_get($1)', [code]));
  return rows[0] ? { lat: Number(rows[0].lat), lng: Number(rows[0].lng) } : null;
}
export async function geoCitySave(tx: Tx, c: { code: string; name: string; state: string; lat: number; lng: number }): Promise<void> {
  await guard(tx.query('select public.geo_city_save($1,$2,$3,$4,$5)', [c.code, c.name, c.state, c.lat, c.lng]));
}
export async function geoZipSave(tx: Tx, z: { zip: string; lat: number | null; lng: number | null; precision: 'cep' | 'city' | null; ibge: string | null; source: string | null; error: string | null }): Promise<void> {
  await guard(tx.query('select public.geo_zip_save($1,$2,$3,$4,$5,$6,$7)', [z.zip, z.lat, z.lng, z.precision, z.ibge, z.source, z.error]));
}
