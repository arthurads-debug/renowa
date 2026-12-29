/** Iniciais para quem não tem foto: primeiro e último nome; sem nome, as duas primeiras letras do e-mail. */
export function initials(name: string | null | undefined, email = ''): string {
  const w = (name ?? '').trim().split(/\s+/).filter((x) => /^\p{L}/u.test(x));
  const s = w.length > 1 ? [...w[0]!][0]! + [...w.at(-1)!][0]! : w[0] ? [...w[0]].slice(0, 2).join('') : email.slice(0, 2);
  return (s || '?').toUpperCase();
}

/** 5511987654321 → (11) 98765-4321. Outros formatos voltam como estão. */
export function formatPhoneBR(digits: string | null | undefined): string {
  const m = digits ? /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digits) : null;
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : digits ?? '';
}
