/** Geometria simples para o mapa de vendas: em que país cai um ponto. */
export type Shape = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
export interface Country { properties: { name: string }; geometry: Shape }
export const UFS = new Set(['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']);

const polygons = (s: Shape) => (s.type === 'Polygon' ? [s.coordinates] : s.coordinates);
export function inside([x, y]: [number, number], s: Shape): boolean {
  return polygons(s).some((rings) => {
    let hit = false; // par-ímpar sobre todos os anéis: buraco conta como fora
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i] as [number, number], [xj, yj] = r[j] as [number, number];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  });
}
const gap = ([x, y]: [number, number], s: Shape) => Math.min(...polygons(s).flatMap((p) => p.flatMap((r) => r.map(([a, b]) => Math.hypot((a! - x) * Math.cos((y * Math.PI) / 180), b! - y)))));
/** Contorno simplificado erra um pouco no litoral: até ~1 grau da costa, vale o país mais próximo. */
export function countryOf(p: [number, number], list: Country[]): string | null {
  const c = list.find((f) => inside(p, f.geometry)); if (c) return c.properties.name;
  let best: string | null = null, d = 1;
  for (const f of list) { const g = gap(p, f.geometry); if (g < d) { d = g; best = f.properties.name; } }
  return best;
}
/** Venda fora do Brasil: estado que não é uma UF e ponto fora do contorno (com folga no litoral). */
export const isAbroad = (s: { state: string; lat: number; lng: number }, brazil: Shape) => !UFS.has(s.state.trim().toUpperCase()) && !inside([s.lng, s.lat], brazil);
