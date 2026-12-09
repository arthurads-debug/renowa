'use client';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import type { ExpressionSpecification, GeoJSONSource, Map as MLMap, MapGeoJSONFeature, Popup, StyleSpecification } from 'maplibre-gl';
import type { MapSale } from '@nutra/domain';

/**
 * Mapa de vendas: globo que, ao aproximar, vira o mapa das ruas (MapLibre + OpenFreeMap, dados do OpenStreetMap).
 * Cada venda é um ponto; de longe, as vendas próximas se juntam num grupo com o total, colorido pela parcela de frustrados.
 * Venda sem endereço localizado na rua fica perto do CEP/centro da cidade (posição fixa pelo id) e com borda escura.
 */
export const STATUS_COLOR = { delivered: '#6CC24A', transit: '#F2B544', frustrated: '#EF5350' } as const;
export type MapFilter = 'all' | 'delivered' | 'transit' | 'frustrated';
export interface MapFocus { lat: number; lng: number; zoom: number; key: number }

const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const BRAZIL: [number, number] = [-52, -14.5];

/** Paleta da marca aplicada ao estilo escuro do OpenFreeMap (ids das camadas lidos do estilo publicado). */
const C = {
  land: '#12302A', water: '#0A1A15', green: '#163A30', building: '#1A4034', buildingLine: '#24503F',
  roadMinor: '#1E4536', roadMajor: '#2C5D48', roadCase: 'rgba(170,230,140,0.16)', motorway: '#3F7D5C',
  boundary: 'rgba(190,240,120,0.45)', boundaryState: 'rgba(190,240,120,0.22)', text: '#B5DCC0', textDim: '#7FB394', halo: '#0A1A15',
};
function brandStyle(s: StyleSpecification): StyleSpecification {
  for (const l of s.layers) {
    const p = ((l as { paint?: Record<string, unknown> }).paint ??= {}); const id = l.id;
    const set = (k: string, v: unknown) => { p[k] = v; };
    if (l.type === 'background') set('background-color', C.land);
    else if (id === 'water') set('fill-color', C.water);
    else if (id === 'waterway') set('line-color', C.water);
    else if (id.startsWith('landcover') || id.startsWith('landuse')) set('fill-color', C.green);
    else if (id === 'building') { set('fill-color', C.building); set('fill-outline-color', C.buildingLine); }
    else if (id.startsWith('road_') && l.type === 'fill') set('fill-color', C.land);
    else if (id.startsWith('road_') && l.type === 'line') set('line-color', C.land);
    else if (id.startsWith('aeroway')) set(l.type === 'fill' ? 'fill-color' : 'line-color', C.roadMinor);
    else if (id.endsWith('_casing')) set('line-color', C.roadCase);
    else if (id === 'highway_major_inner') set('line-color', C.roadMajor);
    else if (id === 'highway_motorway_inner') set('line-color', C.motorway);
    else if (id.startsWith('highway_') && l.type === 'line') set('line-color', C.roadMinor);
    else if (id.startsWith('railway')) set('line-color', id.endsWith('dashline') ? C.land : C.roadMinor);
    else if (id.startsWith('boundary_country')) set('line-color', C.boundary);
    else if (id.startsWith('boundary')) set('line-color', C.boundaryState);
    if (l.type === 'symbol') {
      // nomes em português quando o OpenStreetMap tem (país, estado, cidade); senão o nome local
      const lay = ((l as { layout?: Record<string, unknown> }).layout ??= {});
      if (lay['text-field'] && !id.startsWith('highway') && !id.startsWith('road')) lay['text-field'] = ['coalesce', ['get', 'name:pt'], ['get', 'name:latin'], ['get', 'name']];
      set('text-color', id.startsWith('highway_name') ? C.textDim : id === 'water_name' ? '#3F7D6A' : C.text);
      set('text-halo-color', C.halo);
    }
  }
  s.projection = { type: 'globe' };
  s.sky = {
    'sky-color': '#0F241D', 'horizon-color': '#3E8E5A', 'fog-color': '#0F241D',
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
  };
  return s;
}

/** Desloca a venda aproximada de forma fixa (pelo id), para cada venda ser um ponto e não empilhar no centro. */
function spot(s: MapSale): [number, number] {
  if (s.precision === 'address' || s.precision === 'street') return [s.lng, s.lat];
  let h = 2166136261; for (let i = 0; i < s.id.length; i++) { h ^= s.id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const a = ((h >>> 0) % 3600) / 3600 * Math.PI * 2; const r = Math.sqrt(((h >>> 12) % 1000) / 1000) * (s.precision === 'cep' ? 0.25 : 1.8);
  const dLat = (r * Math.sin(a)) / 111; const dLng = (r * Math.cos(a)) / (111 * Math.cos((s.lat * Math.PI) / 180));
  return [s.lng + dLng, s.lat + dLat];
}

export function salesGeoJSON(sales: MapSale[], filter: MapFilter) {
  return {
    type: 'FeatureCollection' as const,
    features: sales.filter((s) => filter === 'all' || s.cat === filter).map((s) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: spot(s) },
      properties: { id: s.id, cat: s.cat, exact: s.precision === 'address' || s.precision === 'street' ? 1 : 0, number: s.number, customer: s.customer ?? '', cents: s.totalCents },
    })),
  };
}

const share: ExpressionSpecification = ['/', ['get', 'f'], ['max', 1, ['+', ['get', 'd'], ['get', 'f']]]];
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const CAT_LABEL = { delivered: 'Entregue', transit: 'A enviar / a caminho', frustrated: 'Frustrado' } as const;

export function SalesMapGL({ sales, filter, focus, selectedId, onSelect, className }: {
  sales: MapSale[]; filter: MapFilter; focus: MapFocus | null; selectedId: string | null;
  onSelect: (ids: string[]) => void; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const ready = useRef(false);
  const latest = useRef({ sales, filter, onSelect });
  latest.current = { sales, filter, onSelect };

  useEffect(() => {
    let cancelled = false; let popup: Popup | null = null;
    (async () => {
      const ml = await import('maplibre-gl');
      ml.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);
      const style = brandStyle(await (await fetch(STYLE_URL)).json() as StyleSpecification);
      if (cancelled || !box.current) return;
      const map = new ml.Map({
        container: box.current, style, center: BRAZIL, zoom: 2.3, maxZoom: 18.5,
        attributionControl: { compact: true, customAttribution: 'Endereços © OpenStreetMap (Nominatim)' },
      });
      mapRef.current = map;
      map.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
      popup = new ml.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'sales-pop' });

      map.on('error', (e) => console.error('[mapa]', e.error?.message));
      map.on('load', () => {
        const { sales: s, filter: f } = latest.current;
        map.addSource('sales', {
          type: 'geojson', data: salesGeoJSON(s, f), cluster: true, clusterMaxZoom: 14, clusterRadius: 44,
          clusterProperties: {
            d: ['+', ['case', ['==', ['get', 'cat'], 'delivered'], 1, 0]],
            t: ['+', ['case', ['==', ['get', 'cat'], 'transit'], 1, 0]],
            f: ['+', ['case', ['==', ['get', 'cat'], 'frustrated'], 1, 0]],
          },
        });
        map.addLayer({
          id: 'clusters', type: 'circle', source: 'sales', filter: ['has', 'point_count'],
          paint: {
            'circle-color': ['case', ['==', ['+', ['get', 'd'], ['get', 'f']], 0], STATUS_COLOR.transit,
              ['interpolate', ['linear'], share, 0, STATUS_COLOR.delivered, 0.2, STATUS_COLOR.transit, 0.4, STATUS_COLOR.frustrated]],
            'circle-opacity': 0.88,
            'circle-radius': ['step', ['get', 'point_count'], 13, 10, 17, 50, 22, 200, 28],
            'circle-stroke-width': 3, 'circle-stroke-color': 'rgba(10,26,21,0.85)',
          },
        });
        map.addLayer({
          id: 'cluster-count', type: 'symbol', source: 'sales', filter: ['has', 'point_count'],
          layout: { 'text-field': '{point_count_abbreviated}', 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
          paint: { 'text-color': '#0A1A15' },
        });
        map.addLayer({
          id: 'points', type: 'circle', source: 'sales', filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': ['match', ['get', 'cat'], 'delivered', STATUS_COLOR.delivered, 'frustrated', STATUS_COLOR.frustrated, STATUS_COLOR.transit],
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 3.5, 10, 5.5, 16, 8.5],
            'circle-opacity': ['case', ['==', ['get', 'exact'], 1], 1, 0.8],
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 14, 2],
            'circle-stroke-color': ['case', ['==', ['get', 'exact'], 1], '#F4FFEF', '#0A1A15'],
          },
        });
        map.addLayer({
          id: 'selected', type: 'circle', source: 'sales', filter: ['==', ['get', 'id'], ''],
          paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 8, 16, 14], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 3, 'circle-stroke-color': '#D7F98A' },
        });

        map.on('click', 'clusters', async (e) => {
          const ft = e.features?.[0]; if (!ft) return;
          const zoom = await (map.getSource('sales') as GeoJSONSource).getClusterExpansionZoom(ft.properties.cluster_id as number);
          map.easeTo({ center: (ft.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom: Math.min(16, Math.max(zoom + 0.3, map.getZoom() + 2)), duration: reduced() ? 0 : 700 });
        });
        map.on('click', 'points', (e) => {
          const ids = [...new Set((e.features ?? []).map((x) => String(x.properties.id)))];
          if (ids.length) latest.current.onSelect(ids);
        });
        const tip = (e: { features?: MapGeoJSONFeature[]; lngLat: { lng: number; lat: number } }, layer: 'clusters' | 'points') => {
          const ft = e.features?.[0]; if (!ft || !popup) return;
          map.getCanvas().style.cursor = 'pointer';
          const p = ft.properties;
          const html = layer === 'clusters'
            ? `<b>${p.point_count} vendas</b><br><span>${p.d} entregue(s) · ${p.t} a enviar/a caminho · ${p.f} frustrada(s)</span><br><em>clique para aproximar</em>`
            : `<b>Pedido #${p.number}</b>${p.customer ? ` · ${escapeHtml(String(p.customer))}` : ''}<br><span>${CAT_LABEL[p.cat as keyof typeof CAT_LABEL] ?? ''}${p.exact ? '' : ' · local aproximado'}</span>`;
          popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
        };
        map.on('mousemove', 'clusters', (e) => tip(e, 'clusters'));
        map.on('mousemove', 'points', (e) => tip(e, 'points'));
        for (const l of ['clusters', 'points'] as const) map.on('mouseleave', l, () => { map.getCanvas().style.cursor = ''; popup?.remove(); });

        ready.current = true;
        if (box.current) box.current.dataset.state = 'pronto';
        box.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
        // abre no globo e "mergulha" até onde estão as vendas
        const coords = salesGeoJSON(s, 'all').features.map((x) => x.geometry.coordinates);
        if (coords.length) {
          const b = coords.reduce((acc, c) => acc.extend(c), new ml.LngLatBounds(coords[0], coords[0]));
          map.fitBounds(b, { padding: 70, maxZoom: 9, duration: reduced() ? 0 : 2200, essential: false });
        }
      });
    })().catch((e) => console.error('[mapa]', (e as Error).message));
    return () => { cancelled = true; ready.current = false; popup?.remove(); mapRef.current?.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current; if (!map || !ready.current) return;
    (map.getSource('sales') as GeoJSONSource | undefined)?.setData(salesGeoJSON(sales, filter));
  }, [sales, filter]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !ready.current) return;
    map.setFilter('selected', ['==', ['get', 'id'], selectedId ?? '']);
  }, [selectedId]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !focus) return;
    const go = { center: [focus.lng, focus.lat] as [number, number], zoom: focus.zoom };
    if (reduced()) map.jumpTo(go); else map.flyTo({ ...go, duration: 1800, essential: true });
  }, [focus]);

  return <div ref={box} className={className} role="application" aria-label="Mapa de vendas: arraste para mover, role ou pince para aproximar" />;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
