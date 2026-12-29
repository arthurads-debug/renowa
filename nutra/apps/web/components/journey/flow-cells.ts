/** Desenho do fluxo ao vivo: cada etapa é uma célula, cada ponto é uma pessoa ou um pedido, e as correntes ligam as etapas. */
/** Intensidade do verde: 1 = pouca gente (verde fechado) … 5 = muita gente (verde-limão aceso). */
export type CellTone = 1 | 2 | 3 | 4 | 5;
export interface CellData { value: number; hour: number; tone: CellTone; hot: boolean }
export interface CellPos { x: number; y: number; r: number; label: 'up' | 'down' | 'left' | 'right' }
export interface CellLayout { w: number; h: number; tall: boolean; cells: CellPos[] }

const RGB: Record<CellTone, string> = { 1: '58,140,92', 2: '80,172,104', 3: '118,204,112', 4: '160,230,122', 5: '184,242,108' };
/** Tom de cada etapa, comparado com a etapa mais cheia. */
export function cellTones(values: number[]): CellTone[] { const max = Math.max(1, ...values); return values.map((v) => Math.max(1, Math.ceil(Math.sqrt(v / max) * 5)) as CellTone); }
/** Um ponto por pessoa até este limite (acima disso não caberia na célula). */
export const MAX_DOTS = 400;
/** Sobra do desenho em volta da área, para o brilho não acabar em linha reta. */
export const BLEED = 48;

/** Onda no computador, caracol em telas médias e ziguezague no celular. O tamanho da célula acompanha a quantidade. */
export function cellLayout(w: number, values: number[]): CellLayout {
  const max = Math.max(1, ...values); const n = values.length;
  const size = (v: number, lo: number, hi: number) => (v ? lo + (hi - lo) * Math.sqrt(v / max) : lo * .88);
  if (w >= 860) {
    const step = (w - 136) / (n - 1);
    return { w, h: 412, tall: false, cells: values.map((v, i) => ({ x: 70 + step * i, y: i % 2 ? 268 : 146, r: size(v, 41, Math.min(66, step * .57)), label: i % 2 ? 'down' : 'up' })) };
  }
  if (w >= 540) {
    const step = w / 5;
    return { w, h: 470, tall: false, cells: values.map((v, i) => ({ x: i < 5 ? step * (i + .5) : step * (9.5 - i), y: i < 5 ? 144 : 322, r: size(v, 38, Math.min(60, step * .44)), label: i < 5 ? 'up' : 'down' })) };
  }
  const row = 112;
  return { w, h: row * n + 16, tall: true, cells: values.map((v, i) => ({ x: w * (i % 2 ? .75 : .25), y: row * (i + .5) + 8, r: size(v, 38, Math.min(56, w * .17)), label: i % 2 ? 'left' : 'right' })) };
}

interface Dot { a: number; s: number; p: number; q: number; f: number; born: number; travel: boolean; out: number }
const TAU = Math.PI * 2; const TRIP = 1.9;
const ease = (t: number) => (t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

export class FlowCells {
  private g: CanvasRenderingContext2D; private lay: CellLayout | null = null; private data: CellData[] = []; private dots: Dot[][] = [];
  private raf = 0; private sprites = new Map<CellTone, HTMLCanvasElement>(); private dust: { x: number; y: number; z: number; p: number }[] = [];
  mouse: { x: number; y: number } | null = null; hover = -1;
  constructor(private cv: HTMLCanvasElement, private still: boolean) {
    this.g = cv.getContext('2d')!;
    this.dust = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), z: .3 + Math.random() * .7, p: Math.random() * TAU }));
  }
  private now() { return this.still ? 1000 : performance.now() / 1000; }

  set(data: CellData[], lay: CellLayout) {
    const t = this.now(); const first = this.dots.length === 0;
    this.data = data; this.dots = data.map((d, k) => {
      const alive = (this.dots[k] ?? []).filter((x) => !x.out); const gone = (this.dots[k] ?? []).filter((x) => x.out && t - x.out < 1); const want = Math.min(MAX_DOTS, d.value);
      for (let i = alive.length; i < want; i++) {
        alive.push({ a: i * 2.39996 + Math.random() * .5, s: .12 + Math.random() * .05, p: Math.random() * TAU, q: Math.random() * TAU, f: .35 + Math.random() * .6,
          born: this.still ? 0 : t + (first ? .15 * k + Math.random() * 1.3 : Math.random() * .8), travel: true, out: 0 });
      }
      const extra = alive.splice(want); extra.forEach((x) => { x.out = t; });
      return [...alive, ...extra, ...gone];
    });
    if (!this.lay || this.lay.w !== lay.w || this.lay.h !== lay.h) {
      const dpr = Math.min(2, window.devicePixelRatio || 1); this.cv.width = Math.round((lay.w + BLEED * 2) * dpr); this.cv.height = Math.round((lay.h + BLEED * 2) * dpr); this.g.setTransform(dpr, 0, 0, dpr, BLEED * dpr, BLEED * dpr);
    }
    this.lay = lay; if (this.still || !this.raf) this.draw();
  }
  start() { if (this.still || this.raf) return; const loop = () => { this.draw(); this.raf = requestAnimationFrame(loop); }; this.raf = requestAnimationFrame(loop); }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  /** Ponto de luz pronto, para não recalcular o brilho a cada quadro. */
  private sprite(tone: CellTone) {
    let s = this.sprites.get(tone);
    if (!s) {
      s = document.createElement('canvas'); s.width = s.height = 64; const c = s.getContext('2d')!; const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, `rgba(255,255,255,.6)`); gr.addColorStop(.16, `rgba(${RGB[tone]},1)`); gr.addColorStop(.36, `rgba(${RGB[tone]},.95)`); gr.addColorStop(.42, `rgba(${RGB[tone]},.2)`); gr.addColorStop(1, `rgba(${RGB[tone]},0)`);
      c.fillStyle = gr; c.fillRect(0, 0, 64, 64); this.sprites.set(tone, s);
    }
    return s;
  }
  private light(tone: CellTone, x: number, y: number, r: number, alpha: number) { if (alpha <= .01) return; this.g.globalAlpha = Math.min(1, alpha); const k = r * 5; this.g.drawImage(this.sprite(tone), x - k / 2, y - k / 2, k, k); }

  /** Corrente entre a etapa k-1 e a k (a primeira vem de fora da tela). `off` separa os fios. */
  private stream(k: number, u: number, off: number, t: number): [number, number] {
    const L = this.lay!; const b = L.cells[k]!; const a = k ? L.cells[k - 1]! : L.tall ? { x: b.x, y: -30 } : { x: -40, y: b.y + 40 };
    const vert = L.tall || Math.abs(a.x - b.x) < 5; const mx = (b.x - a.x) * .55, my = (b.y - a.y) * .55;
    const c1 = vert ? [a.x, a.y + my] : [a.x + mx, a.y], c2 = vert ? [b.x, b.y - my] : [b.x - mx, b.y]; const v = 1 - u;
    const x = v * v * v * a.x + 3 * v * v * u * c1[0]! + 3 * v * u * u * c2[0]! + u * u * u * b.x; const y = v * v * v * a.y + 3 * v * v * u * c1[1]! + 3 * v * u * u * c2[1]! + u * u * u * b.y;
    const w = Math.sin(u * Math.PI) * (off * 9 + Math.sin(u * 5 + t * .9 + off * 2 + k) * 4); return vert ? [x + w, y] : [x + w * .4, y + w];
  }
  /** Raio da membrana em cada ângulo: ela respira e ondula. */
  private wall(k: number, a: number, t: number) {
    const c = this.lay!.cells[k]!; const hot = this.data[k]!.hot; const s = hot ? 1.7 : 1;
    return c.r * (1 + .016 * Math.sin(t * 1.1 * s + k) + .03 * Math.sin(3 * a + t * .7 * s + k * 2) + .02 * Math.sin(5 * a - t * .9 * s + k) + (this.hover === k ? .04 : 0));
  }

  private draw() {
    const L = this.lay; if (!L) return; const g = this.g, t = this.now(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(-BLEED, -BLEED, L.w + BLEED * 2, L.h + BLEED * 2);
    // poeira ao fundo, bem de leve
    for (const d of this.dust) { const x = ((d.x + t * .004 * d.z) % 1) * L.w, y = d.y * L.h + Math.sin(t * .3 + d.p) * 8; g.globalAlpha = .07 + .1 * d.z * (.5 + .5 * Math.sin(t * .8 + d.p)); g.fillStyle = '#DFF8C3'; g.beginPath(); g.arc(x, y, .6 + d.z, 0, TAU); g.fill(); }
    // correntes
    for (let k = 1; k < L.cells.length; k++) {
      const d = this.data[k]!; const on = d.value > 0 || d.hour > 0; g.lineWidth = 1.2; g.strokeStyle = `rgb(${RGB[d.tone]})`;
      for (const off of [-1, 0, 1]) { g.globalAlpha = on ? (off ? .16 : .3) : .1; g.beginPath(); for (let i = 0; i <= 26; i++) { const [x, y] = this.stream(k, i / 26, off, t); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); }
      if (!on || this.still) continue;
      // mais movimento na última hora = corrente mais cheia e mais rápida
      const many = d.hour ? Math.min(16, 5 + d.hour) : 3; const speed = d.hour ? .26 : .13;
      for (let i = 0; i < many; i++) { const u = (t * speed + i / many + Math.sin(i * 7.3) * .04 + 1) % 1; const [x, y] = this.stream(k, u, Math.sin(i * 2.4), t); this.light(d.tone, x, y, 1.5 + (i % 3) * .35, Math.sin(u * Math.PI) * (d.hour ? .9 : .5)); }
    }
    // células
    L.cells.forEach((c, k) => {
      const d = this.data[k]!; const rgb = RGB[d.tone]; const full = d.value > 0; const lit = this.hover === k;
      const halo = g.createRadialGradient(c.x, c.y, c.r * .7, c.x, c.y, c.r * 1.75); halo.addColorStop(0, `rgba(${rgb},${full ? (d.hot ? .42 : lit ? .36 : .22) : .06})`); halo.addColorStop(1, `rgba(${rgb},0)`);
      g.globalAlpha = 1; g.fillStyle = halo; g.beginPath(); g.arc(c.x, c.y, c.r * 1.75, 0, TAU); g.fill();
      if (d.hot && !this.still) for (let i = 0; i < 2; i++) { const u = (t * .45 + i / 2) % 1; g.globalAlpha = (1 - u) * .5; g.strokeStyle = `rgb(${rgb})`; g.lineWidth = 1.5; g.beginPath(); g.arc(c.x, c.y, c.r * (1.02 + u * .42), 0, TAU); g.stroke(); }
      const skin = (grow: number, lag: number) => { g.beginPath(); for (let i = 0; i <= 56; i++) { const a = (i / 56) * TAU; const r = this.wall(k, a, t - lag) + grow; const x = c.x + Math.cos(a) * r, y = c.y + Math.sin(a) * r; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); };
      skin(0, 0); g.globalAlpha = 1; g.fillStyle = '#0D231C'; g.fill();
      const body = g.createRadialGradient(c.x - c.r * .35, c.y - c.r * .45, c.r * .1, c.x, c.y, c.r * 1.05); body.addColorStop(0, `rgba(${rgb},${full ? .34 : .1})`); body.addColorStop(.6, `rgba(${rgb},${full ? .12 : .04})`); body.addColorStop(1, `rgba(${rgb},${full ? .38 : .1})`);
      g.fillStyle = body; g.fill(); g.strokeStyle = `rgba(${rgb},${full ? .95 : .35})`; g.lineWidth = 1.6; g.stroke();
      skin(5, .5); g.strokeStyle = `rgba(${rgb},${full ? .28 : .1})`; g.lineWidth = 1; g.stroke();
    });
    // pessoas e pedidos
    g.globalCompositeOperation = 'lighter';
    L.cells.forEach((c, k) => {
      const d = this.data[k]!; const list = this.dots[k]!; const count = Math.max(1, Math.min(MAX_DOTS, d.value)); const fast = d.hot ? 2 : 1;
      const base = Math.max(1.35, Math.min(4.6, (c.r * .62) / Math.sqrt(count)));
      for (const o of list) {
        const age = t - o.born; if (age < 0) continue;
        const a = o.a + o.s * t * fast + .22 * Math.sin(t * o.f + o.p); const depth = .5 + .5 * Math.sin(t * o.f * .7 * fast + o.q); const edge = this.wall(k, a, t) - base * 1.5; const inner = c.r * (count > 40 ? .5 : .58); const r = inner + Math.max(0, edge - inner) * depth;
        let x = c.x + Math.cos(a) * r, y = c.y + Math.sin(a) * r; let alpha = .5 + .4 * Math.sin(t * o.f * 1.7 + o.p) ** 2; let rad = base * (.8 + .35 * Math.sin(o.q) ** 2);
        if (o.travel && age < TRIP) { // nasce viajando da etapa anterior
          const u = ease(age / TRIP); const [sx, sy] = this.stream(k, u, Math.sin(o.p), t); const m = Math.max(0, (u - .7) / .3); x = sx + (x - sx) * m; y = sy + (y - sy) * m; rad *= 1.25; alpha = Math.min(1, age * 3);
        } else o.travel = false;
        if (o.out) { const z = 1 - (t - o.out); if (z <= 0) continue; alpha *= z; rad *= 1 + (1 - z); }
        if (this.mouse) { const dx = x - this.mouse.x, dy = y - this.mouse.y, h = Math.hypot(dx, dy); if (h < 60 && h > .1) { const p = ((60 - h) / 60) ** 2 * 26; x += (dx / h) * p; y += (dy / h) * p; } }
        this.light(d.tone, x, y, rad, alpha);
      }
    });
    if (this.dots.some((l) => l.length > MAX_DOTS)) this.dots = this.dots.map((l) => l.filter((o) => !o.out || t - o.out < 1));
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
