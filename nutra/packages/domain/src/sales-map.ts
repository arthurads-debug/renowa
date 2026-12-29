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

/** Estados onde já houve venda, em qualquer data (sigla → pedidos confirmados). */
export async function salesStates(tx: Tx, org: string): Promise<Record<string, number>> {
  await requirePermission(tx, org, 'reports.read');
  const r = (await guard(tx.query<{ m: Record<string, unknown> }>('select public.sales_states($1) as m', [org]))).rows[0]!.m;
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, n(v)]));
}

/** Uma venda no mapa (um pedido enviado). Nome e endereço vêm nulos para quem não pode vê-los. */
export interface MapSale {
  id: string; number: number; cat: 'delivered' | 'transit' | 'frustrated'; logistics: string; financial: string;
  totalCents: number; receivedCents: number; confirmedAt: string; city: string; state: string;
  lat: number; lng: number; precision: 'address' | 'street' | 'cep' | 'city';
  customer: string | null; address: string | null;
}
const PRECISION = ['address', 'street', 'cep', 'city'] as const;
const CATS = ['delivered', 'transit', 'frustrated'] as const;

export async function salesMapOrders(tx: Tx, org: string, raw: unknown): Promise<MapSale[]> {
  const p = periodInput.safeParse(raw);
  if (!p.success) throw new DomainError('invalid', 'período inválido');
  await requirePermission(tx, org, 'reports.read');
  const r = (await guard(tx.query<{ m: Record<string, unknown>[] }>('select public.sales_map_orders($1,$2,$3) as m', [org, p.data.from, p.data.to]))).rows[0]!.m ?? [];
  return r.map((x) => ({
    id: String(x.id), number: n(x.number),
    cat: (CATS as readonly string[]).includes(String(x.cat)) ? (x.cat as MapSale['cat']) : 'transit',
    logistics: String(x.logistics ?? ''), financial: String(x.financial ?? ''),
    totalCents: n(x.total_cents), receivedCents: n(x.received_cents), confirmedAt: String(x.confirmed_at ?? ''),
    city: String(x.city ?? '—'), state: String(x.state ?? '—'), lat: n(x.lat), lng: n(x.lng),
    precision: (PRECISION as readonly string[]).includes(String(x.precision)) ? (x.precision as MapSale['precision']) : 'city',
    customer: typeof x.customer === 'string' ? x.customer : null, address: typeof x.address === 'string' ? x.address : null,
  }));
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

/** Endereços a localizar na rua (teto global de 3 por minuto, decidido no banco). */
export interface AddressPending { key: string; street: string; number: string | null; zip: string | null; city: string | null; state: string | null; refLat: number | null; refLng: number | null }
export async function geoAddressPending(tx: Tx, limit = 3): Promise<AddressPending[]> {
  const { rows } = await guard(tx.query('select * from public.geo_address_pending($1)', [limit]));
  const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return rows.map((r) => ({ key: String(r.key), street: String(r.street), number: s(r.number), zip: s(r.zip), city: s(r.city), state: s(r.state),
    refLat: r.ref_lat === null ? null : Number(r.ref_lat), refLng: r.ref_lng === null ? null : Number(r.ref_lng) }));
}
export async function geoAddressSave(tx: Tx, a: { key: string; lat: number | null; lng: number | null; precision: 'address' | 'street' | null; error: string | null }): Promise<void> {
  await guard(tx.query('select public.geo_address_save($1,$2,$3,$4,$5)', [a.key, a.lat, a.lng, a.precision, a.error]));
}
