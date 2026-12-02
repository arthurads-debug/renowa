/** Dinheiro sempre em centavos inteiros (BRL). Nada de float para valores. */
export type Cents = number & { readonly __brand: 'Cents' };

export function cents(v: number): Cents {
  if (!Number.isSafeInteger(v)) throw new RangeError(`valor em centavos inválido: ${v}`);
  return v as Cents;
}

/** Converte "1.234,56" / "1234.56" / "1234" (reais) para centavos sem erro de ponto flutuante. */
export function parseBRL(input: string): Cents {
  const s = input.trim().replace(/^R\$\s*/, '').replace(/\s/g, '');
  if (!/^-?\d{1,3}(\.\d{3})*(,\d{1,2})?$|^-?\d+([.,]\d{1,2})?$/.test(s)) throw new RangeError(`valor inválido: ${input}`);
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  let intPart: string; let frac = '';
  if (/,\d{1,2}$/.test(body)) { [intPart, frac] = [body.slice(0, body.lastIndexOf(',')).replace(/\./g, ''), body.slice(body.lastIndexOf(',') + 1)]; }
  else if (/^\d+\.\d{1,2}$/.test(body)) { [intPart, frac] = body.split('.') as [string, string]; }
  else intPart = body.replace(/\./g, '');
  const v = Number(intPart) * 100 + Number((frac + '00').slice(0, 2));
  return cents(neg ? -v : v);
}

export function formatBRL(v: Cents | number): string {
  const n = Math.abs(v);
  const s = `${Math.floor(n / 100).toLocaleString('pt-BR')},${String(n % 100).padStart(2, '0')}`;
  return `${v < 0 ? '-' : ''}R$ ${s}`;
}

/** Divide um total em partes proporcionais sem perder centavos (método do maior resto). */
export function allocate(total: Cents, weights: number[]): Cents[] {
  if (weights.length === 0) return [];
  if (weights.some((w) => w < 0 || !Number.isFinite(w))) throw new RangeError('pesos inválidos');
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) throw new RangeError('soma dos pesos é zero');
  const raw = weights.map((w) => (total * w) / sum);
  const base = raw.map((r) => Math.floor(r));
  let rest = total - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, idx) => [r - Math.floor(r), idx] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, idx] of order) { if (rest <= 0) break; base[idx]! += 1; rest -= 1; }
  return base.map(cents);
}

/** Percentual em pontos-base (1% = 100 bp), arredondado half-even. */
export function applyBasisPoints(amount: Cents, bp: number): Cents {
  if (!Number.isInteger(bp)) throw new RangeError('basis points deve ser inteiro');
  const num = amount * bp;
  const q = Math.trunc(num / 10000);
  const r = num - q * 10000;
  const twice = Math.abs(r) * 2;
  if (twice > 10000 || (twice === 10000 && q % 2 !== 0)) return cents(q + Math.sign(num));
  return cents(q);
}
