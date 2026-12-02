import 'server-only';
import { parseDatabaseUrl } from '@nutra/database';

/** Variáveis exigidas pela Fase 1 (lidas só no servidor; nada vai para o bundle do navegador). */
export const REQUIRED = ['NUTRA_SUPABASE_URL', 'NUTRA_SUPABASE_ANON_KEY', 'DATABASE_URL'] as const;

/** Variáveis ausentes ou inválidas (DATABASE_URL é validada; a senha nunca aparece). */
export function missingConfig(): string[] {
  return REQUIRED.filter((k) => (k === 'DATABASE_URL' ? !parseDatabaseUrl(process.env[k]).ok : !process.env[k]));
}

/** Motivo legível de a DATABASE_URL ser recusada, ou null se está válida. */
export function databaseUrlProblem(): string | null {
  const r = parseDatabaseUrl(process.env.DATABASE_URL);
  return r.ok ? null : r.reason;
}

export function supabaseEnv() {
  const url = process.env.NUTRA_SUPABASE_URL; const key = process.env.NUTRA_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url, key };
}
