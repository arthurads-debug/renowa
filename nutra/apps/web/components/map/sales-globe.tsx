'use client';
/**
 * Globo 3D do mapa de vendas (three.js). Continentes em pontilhado (Natural Earth, domínio público, pacote world-atlas),
 * divisas dos estados do Brasil (IBGE) e um marcador por local: a rosca mostra a proporção de pedidos entregues,
 * a caminho e frustrados; o tamanho, quantos pedidos saíram dali.
 * Gira com o mouse/dedo, aproxima com a roda/pinça, voa até um local escolhido na lista.
 * Respeita prefers-reduced-motion, só desenha quando visível e descarta tudo ao desmontar. Sem WebGL, avisa.
 */
import { useEffect, useRef, useState } from 'react';
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon, Position } from 'geojson';

export type MapFilter = 'all' | 'delivered' | 'transit' | 'frustrated';
export interface GlobePoint {
  lat: number; lng: number; city: string; state: string; precision: 'cep' | 'city';
  orders: number; delivered: number; transit: number; frustrated: number;
}
export const STATUS_COLOR = { delivered: '#6CC24A', transit: '#F2B544', frustrated: '#EF5350' } as const;

interface GlobeApi {
  setPoints: (points: GlobePoint[], filter: MapFilter) => void;
  flyTo: (lat: number, lng: number) => void;
  setAutoRotate: (on: boolean) => void;
}

const BR_CENTER = { lat: -14.5, lng: -52 };
const valueOf = (p: GlobePoint, f: MapFilter) => (f === 'all' ? p.orders : p[f]);

/** lat/lng → ponto na esfera de raio r (mesma convenção das coordenadas UV da SphereGeometry). */
function toXYZ(lat: number, lng: number, r: number): [number, number, number] {
  const phi = ((lng + 180) / 360) * Math.PI * 2;
  const la = (lat * Math.PI) / 180;
  return [-Math.cos(phi) * Math.cos(la) * r, Math.sin(la) * r, Math.sin(phi) * Math.cos(la) * r];
}

/**
 * Desenha anéis lon/lat no canvas equirretangular. Polígonos que cruzam o antimeridiano (Fiji, Rússia):
 * no contorno, o traço é interrompido; no preenchimento, a longitude segue contínua e o desenho se repete
 * deslocado uma volta, para não riscar uma faixa atravessando o mapa.
 */
function tracePolygons(ctx: CanvasRenderingContext2D, geom: Geometry, W: number, H: number, forFill: boolean) {
  const rings: Position[][] = geom.type === 'Polygon' ? (geom as Polygon).coordinates
    : geom.type === 'MultiPolygon' ? (geom as MultiPolygon).coordinates.flat() : [];
  const X = (lng: number) => ((lng + 180) / 360) * W; const Y = (lat: number) => ((90 - lat) / 180) * H;
  for (const ring of rings) {
    if (!forFill) {
      ring.forEach(([lng, lat], i) => {
        const prev = ring[i - 1];
        if (i === 0 || (prev && Math.abs(lng! - prev[0]!) > 180)) ctx.moveTo(X(lng!), Y(lat!)); else ctx.lineTo(X(lng!), Y(lat!));
      });
      continue;
    }
    let off = 0; let min = Infinity; let max = -Infinity;
    const pts = ring.map(([lng, lat], i) => {
      const prev = ring[i - 1];
      if (prev) { const jump = lng! - prev[0]!; if (jump > 180) off -= 360; else if (jump < -180) off += 360; }
      const x = X(lng! + off); min = Math.min(min, x); max = Math.max(max, x);
      return [x, Y(lat!)] as const;
    });
    const shifts = [0, ...(max > W ? [-W] : []), ...(min < 0 ? [W] : [])];
    for (const dx of shifts) {
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + dx, y) : ctx.lineTo(x + dx, y)));
      ctx.closePath();
    }
  }
}

export function SalesGlobe({ points, filter, focus, autoRotate, onSelect, onHover, className = '' }: {
  points: GlobePoint[]; filter: MapFilter; focus: { lat: number; lng: number; key: number } | null; autoRotate: boolean;
  onSelect: (index: number | null) => void; onHover?: (index: number | null) => void; className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<GlobeApi | null>(null);
  const latest = useRef({ points, filter, onSelect, onHover, autoRotate });
  latest.current = { points, filter, onSelect, onHover, autoRotate };
  const [state, setState] = useState<'loading' | 'ready' | 'nowebgl'>('loading');

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const [THREE, { OrbitControls }, topo, countriesJson] = await Promise.all([
        import('three'), import('three/examples/jsm/controls/OrbitControls.js'), import('topojson-client'),
        import('world-atlas/countries-110m.json'),
      ]);
      if (disposed) return;
      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { setState('nowebgl'); return; }

      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.touchAction = 'none';
      renderer.domElement.setAttribute('aria-label', 'Globo com os locais de entrega dos pedidos');
      renderer.domElement.setAttribute('role', 'img');
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const FOV = 35;
      const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 50);
      camera.position.set(...toXYZ(BR_CENTER.lat, BR_CENTER.lng, 3.8));
      camera.lookAt(0, 0, 0);

      // ---------- textura do planeta (equirretangular, desenhada em canvas) ----------
      const W = Math.min(4096, renderer.capabilities.maxTextureSize, window.innerWidth < 760 ? 2048 : 4096); const H = W / 2;
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      const countries = topo.feature(countriesJson as never, (countriesJson as unknown as { objects: { countries: never } }).objects.countries) as unknown as FeatureCollection;
      const brazil = countries.features.find((f) => String(f.id) === '076');

      const ocean = ctx.createLinearGradient(0, 0, 0, H);
      ocean.addColorStop(0, '#0C2219'); ocean.addColorStop(0.5, '#0F2A1F'); ocean.addColorStop(1, '#0C2219');
      ctx.fillStyle = ocean; ctx.fillRect(0, 0, W, H);
      // grade de latitude/longitude, bem discreta
      ctx.strokeStyle = 'rgba(184,236,132,0.05)'; ctx.lineWidth = W / 4096;
      for (let lng = -180; lng <= 180; lng += 15) { const x = ((lng + 180) / 360) * W; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let lat = -75; lat <= 75; lat += 15) { const y = ((90 - lat) / 180) * H; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

      // máscara de terra (e do Brasil) para o pontilhado
      const mask = (feats: Feature[]) => {
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const m = c.getContext('2d')!; m.fillStyle = '#fff';
        for (const f of feats) { if (!f.geometry) continue; m.beginPath(); tracePolygons(m, f.geometry, W, H, true); m.fill('evenodd'); }
        return m.getImageData(0, 0, W, H).data;
      };
      const land = mask(countries.features);
      const br = brazil ? mask([brazil]) : null;
      const step = W / 512;
      for (let y = step / 2; y < H; y += step) {
        const lat = 90 - (y / H) * 180;
        const sx = step / Math.max(0.18, Math.cos((lat * Math.PI) / 180));
        for (let x = sx / 2; x < W; x += sx) {
          const idx = (Math.floor(y) * W + Math.floor(x)) * 4;
          if (!land[idx + 3]) continue;
          const inBr = br && br[idx + 3];
          ctx.fillStyle = inBr ? 'rgba(158,220,94,0.55)' : 'rgba(130,180,150,0.4)';
          ctx.beginPath(); ctx.arc(x, y, step * (inBr ? 0.34 : 0.3), 0, Math.PI * 2); ctx.fill();
        }
      }
      // contorno dos países e destaque do Brasil
      ctx.strokeStyle = 'rgba(120,170,140,0.22)'; ctx.lineWidth = W / 3000;
      for (const f of countries.features) { if (!f.geometry) continue; ctx.beginPath(); tracePolygons(ctx, f.geometry, W, H, false); ctx.stroke(); }
      if (brazil?.geometry) {
        ctx.fillStyle = 'rgba(158,220,94,0.06)'; ctx.beginPath(); tracePolygons(ctx, brazil.geometry, W, H, true); ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(184,236,132,0.8)'; ctx.lineWidth = W / 1600; ctx.beginPath(); tracePolygons(ctx, brazil.geometry, W, H, false); ctx.stroke();
      }

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), new THREE.MeshBasicMaterial({ map: texture }));
      scene.add(globe);

      // divisas dos estados (IBGE), quando chegarem
      fetch('/nutra/api/mapa/estados').then((r) => (r.ok ? r.json() : null)).then((t) => {
        if (disposed || !t?.objects?.BRUF) return;
        const ufs = topo.feature(t, t.objects.BRUF) as unknown as FeatureCollection;
        ctx.strokeStyle = 'rgba(184,236,132,0.38)'; ctx.lineWidth = W / 3600;
        for (const f of ufs.features) { if (!f.geometry) continue; ctx.beginPath(); tracePolygons(ctx, f.geometry, W, H, false); ctx.stroke(); }
        texture.needsUpdate = true; dirty = true;
      }).catch(() => undefined);

      // atmosfera: brilho lima na borda
      const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.1, 64, 48), new THREE.ShaderMaterial({
        transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { c: { value: new THREE.Color('#9EDC5E') } },
        vertexShader: 'varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv; }',
        // face de trás da casca: some na borda de fora (normal perpendicular à visão) e cresce junto ao planeta
        fragmentShader: 'uniform vec3 c; varying vec3 vN; varying vec3 vP; void main(){ float d = clamp(-dot(vN, normalize(-vP)), 0.0, 1.0); float i = pow(d, 2.2) * 2.4; gl_FragColor = vec4(c, clamp(i, 0.0, 1.0) * 0.55); }',
      }));
      scene.add(atmosphere);

      // ---------- marcadores ----------
      const markers = new THREE.Group(); scene.add(markers);
      const texCache = new Map<string, InstanceType<typeof THREE.CanvasTexture>>();
      /** Rosca com a proporção entregue / a caminho / frustrado (arredondada em 5% para reaproveitar texturas). */
      const donut = (d: number, t: number, f: number) => {
        const tot = d + t + f || 1; const q = (v: number) => Math.round((v / tot) * 20) / 20;
        const key = `${q(d)}|${q(t)}|${q(f)}`;
        const hit = texCache.get(key); if (hit) return hit;
        const S = 128; const c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d')!;
        const r = S / 2;
        g.beginPath(); g.arc(r, r, r - 4, 0, Math.PI * 2); g.fillStyle = 'rgba(15,36,29,0.92)'; g.fill();
        let a = -Math.PI / 2;
        for (const [v, col] of [[q(d), STATUS_COLOR.delivered], [q(t), STATUS_COLOR.transit], [q(f), STATUS_COLOR.frustrated]] as const) {
          if (v <= 0) continue;
          const b = a + v * Math.PI * 2;
          g.beginPath(); g.arc(r, r, r - 14, a, b); g.strokeStyle = col; g.lineWidth = 22; g.stroke();
          a = b;
        }
        g.beginPath(); g.arc(r, r, r - 30, 0, Math.PI * 2); g.fillStyle = 'rgba(15,36,29,0.95)'; g.fill();
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; texCache.set(key, tex);
        return tex;
      };
      const solid = (color: string) => {
        const hit = texCache.get(color); if (hit) return hit;
        const S = 128; const c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d')!;
        const grd = g.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S / 2);
        grd.addColorStop(0, color); grd.addColorStop(0.55, color); grd.addColorStop(0.62, 'rgba(15,36,29,0.9)'); grd.addColorStop(1, 'rgba(15,36,29,0)');
        g.fillStyle = grd; g.fillRect(0, 0, S, S);
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; texCache.set(color, tex);
        return tex;
      };
      interface Marker { sprite: InstanceType<typeof THREE.Sprite>; normal: InstanceType<typeof THREE.Vector3>; px: number; index: number }
      let list: Marker[] = [];
      let selected = -1; let hovered = -1;
      const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: solid('rgba(184,236,132,0)'), transparent: true, depthTest: false, sizeAttenuation: false }));
      {
        const S = 128; const c = document.createElement('canvas'); c.width = S; c.height = S; const g = c.getContext('2d')!;
        g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 6, 0, Math.PI * 2); g.strokeStyle = '#B8EC84'; g.lineWidth = 8; g.stroke();
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; (ring.material as InstanceType<typeof THREE.SpriteMaterial>).map = t;
      }
      ring.visible = false; ring.renderOrder = 10; scene.add(ring);

      let viewH = 1;
      const pxToScale = (px: number) => (px / viewH) * 2 * Math.tan((FOV * Math.PI) / 360);

      const setPoints = (pts: GlobePoint[], f: MapFilter) => {
        for (const m of list) { markers.remove(m.sprite); m.sprite.material.dispose(); }
        list = [];
        const max = Math.max(1, ...pts.map((p) => valueOf(p, f)));
        pts.forEach((p, index) => {
          const v = valueOf(p, f); if (v <= 0) return;
          const map = f === 'all' ? donut(p.delivered, p.transit, p.frustrated) : solid(STATUS_COLOR[f]);
          const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, sizeAttenuation: false }));
          const [x, y, z] = toXYZ(p.lat, p.lng, 1.004);
          sprite.position.set(x, y, z);
          const px = 9 + 21 * Math.sqrt(v / max);
          sprite.scale.setScalar(pxToScale(px));
          sprite.renderOrder = 2 + v / max;
          markers.add(sprite);
          list.push({ sprite, normal: new THREE.Vector3(x, y, z).normalize(), px, index });
        });
        selected = -1; ring.visible = false; dirty = true;
      };

      // ---------- controles ----------
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true; controls.dampingFactor = 0.08; controls.enablePan = false;
      controls.minDistance = 1.25; controls.maxDistance = 5.5; controls.zoomSpeed = 0.8;
      controls.autoRotate = !reduce && latest.current.autoRotate; controls.autoRotateSpeed = 0.35;
      let dirty = true;
      controls.addEventListener('change', () => { dirty = true; });
      controls.addEventListener('start', () => { flight = null; });

      // voo suave até um local
      let flight: { from: InstanceType<typeof THREE.Vector3>; to: InstanceType<typeof THREE.Vector3>; t0: number; dur: number; d0: number; d1: number } | null = null;
      const flyTo = (lat: number, lng: number) => {
        const d0 = camera.position.length(); const d1 = Math.min(Math.max(d0, 1.7), 2.2);
        const to = new THREE.Vector3(...toXYZ(lat, lng, 1)).normalize();
        if (reduce) { camera.position.copy(to.multiplyScalar(d1)); controls.update(); dirty = true; return; }
        flight = { from: camera.position.clone().normalize(), to, t0: performance.now(), dur: 1100, d0, d1 };
      };

      // ---------- tamanho ----------
      const resize = () => {
        const w = el.clientWidth || 1; const h = el.clientHeight || 1;
        viewH = h; renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
        camera.aspect = w / h; camera.updateProjectionMatrix();
        for (const m of list) m.sprite.scale.setScalar(pxToScale(m.px));
        dirty = true;
      };
      const ro = new ResizeObserver(resize); ro.observe(el); resize();

      // ---------- escolher um marcador (pelo ponto mais próximo na tela) ----------
      const v = new THREE.Vector3(); const camDir = new THREE.Vector3();
      const pick = (cx: number, cy: number): number => {
        const rect = renderer.domElement.getBoundingClientRect();
        const mx = cx - rect.left; const my = cy - rect.top;
        camDir.copy(camera.position).normalize();
        let best = -1; let bestD = Infinity;
        for (const m of list) {
          if (m.normal.dot(camDir) < 0.2) continue;
          v.copy(m.sprite.position).project(camera);
          const sx = ((v.x + 1) / 2) * rect.width; const sy = ((1 - v.y) / 2) * rect.height;
          const d = Math.hypot(sx - mx, sy - my);
          if (d <= m.px / 2 + 6 && d < bestD) { bestD = d; best = m.index; }
        }
        return best;
      };
      let down: { x: number; y: number } | null = null;
      const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
      const onUp = (e: PointerEvent) => {
        if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
        down = null;
        const i = pick(e.clientX, e.clientY);
        selected = i;
        const m = list.find((x) => x.index === i);
        ring.visible = !!m;
        if (m) { ring.position.copy(m.sprite.position); ring.scale.setScalar(pxToScale(m.px + 12)); }
        dirty = true;
        latest.current.onSelect(i >= 0 ? i : null);
      };
      const onMove = (e: PointerEvent) => {
        if (e.buttons) return;
        const i = pick(e.clientX, e.clientY);
        if (i !== hovered) { hovered = i; renderer.domElement.style.cursor = i >= 0 ? 'pointer' : 'grab'; latest.current.onHover?.(i >= 0 ? i : null); }
      };
      const onLeave = () => { if (hovered !== -1) { hovered = -1; latest.current.onHover?.(null); } };
      renderer.domElement.addEventListener('pointerdown', onDown);
      renderer.domElement.addEventListener('pointerup', onUp);
      renderer.domElement.addEventListener('pointermove', onMove);
      renderer.domElement.addEventListener('pointerleave', onLeave);
      renderer.domElement.style.cursor = 'grab';

      // ---------- laço de desenho (só quando visível) ----------
      let visible = true; let raf = 0;
      const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) loop(); }, { threshold: 0 });
      io.observe(el);
      const loop = () => {
        cancelAnimationFrame(raf);
        if (!visible || document.hidden || disposed) return;
        raf = requestAnimationFrame(loop);
        if (flight) {
          const k = Math.min(1, (performance.now() - flight.t0) / flight.dur); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
          const dir = flight.from.clone().lerp(flight.to, e).normalize();
          camera.position.copy(dir.multiplyScalar(flight.d0 + (flight.d1 - flight.d0) * e));
          dirty = true; if (k >= 1) flight = null;
        }
        controls.rotateSpeed = Math.max(0.1, Math.min(0.7, (camera.position.length() - 1) * 0.25));
        controls.update();
        if (!dirty && !controls.autoRotate) return;
        camDir.copy(camera.position).normalize();
        for (const m of list) m.sprite.visible = m.normal.dot(camDir) > 0.12;
        if (ring.visible) {
          const m = list.find((x) => x.index === selected);
          ring.visible = !!m && m.sprite.visible;
          if (m && !reduce) ring.scale.setScalar(pxToScale(m.px + 12 + Math.sin(performance.now() / 260) * 3));
        }
        renderer.render(scene, camera);
        dirty = !!flight || ring.visible;
      };
      const onVis = () => { if (!document.hidden) { dirty = true; loop(); } };
      document.addEventListener('visibilitychange', onVis);

      api.current = {
        setPoints,
        flyTo,
        setAutoRotate: (on) => { controls.autoRotate = on && !reduce; dirty = true; loop(); },
      };
      setPoints(latest.current.points, latest.current.filter);
      setState('ready');
      loop();

      cleanup = () => {
        cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); controls.dispose();
        document.removeEventListener('visibilitychange', onVis);
        renderer.domElement.removeEventListener('pointerdown', onDown);
        renderer.domElement.removeEventListener('pointerup', onUp);
        renderer.domElement.removeEventListener('pointermove', onMove);
        renderer.domElement.removeEventListener('pointerleave', onLeave);
        for (const m of list) m.sprite.material.dispose();
        for (const t of texCache.values()) t.dispose();
        (ring.material as InstanceType<typeof THREE.SpriteMaterial>).map?.dispose(); ring.material.dispose();
        texture.dispose(); globe.geometry.dispose(); (globe.material as InstanceType<typeof THREE.Material>).dispose();
        atmosphere.geometry.dispose(); (atmosphere.material as InstanceType<typeof THREE.Material>).dispose();
        renderer.dispose(); renderer.domElement.remove();
        api.current = null;
      };
    })().catch((e) => { console.error('[globo]', e); setState('nowebgl'); });

    return () => { disposed = true; cleanup(); };
  }, []);

  useEffect(() => { api.current?.setPoints(points, filter); }, [points, filter]);
  useEffect(() => { if (focus) api.current?.flyTo(focus.lat, focus.lng); }, [focus]);
  useEffect(() => { api.current?.setAutoRotate(autoRotate); }, [autoRotate]);

  return (
    <div ref={host} className={`relative ${className}`}>
      {state === 'loading' && <div className="absolute inset-0 grid place-items-center text-sm text-white/50">Carregando o globo…</div>}
      {state === 'nowebgl' && <div className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-white/60">Este navegador não conseguiu desenhar o globo em 3D. A lista ao lado mostra os mesmos números.</div>}
    </div>
  );
}
