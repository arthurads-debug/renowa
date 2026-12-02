import 'server-only';

/** Variáveis exigidas pela Fase 1 (lidas só no servidor; nada vai para o bundle do navegador). */
export const REQUIRED = ['NUTRA_SUPABASE_URL', 'NUTRA_SUPABASE_ANON_KEY', 'DATABASE_URL'] as const;

export function missingConfig(): string[] {
  return REQUIRED.filter((k) => !process.env[k]);
}

export function supabaseEnv() {
  const url = process.env.NUTRA_SUPABASE_URL; const key = process.env.NUTRA_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url, key };
}
