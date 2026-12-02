import pg from 'pg';

export type Tx = pg.PoolClient;
export interface Db { pool: pg.Pool; end(): Promise<void> }

let shared: Db | undefined;

/** Pool único por processo. DATABASE_URL = conexão do Supabase (pooler, modo transação). */
export function getDb(raw = process.env.DATABASE_URL): Db {
  if (shared) return shared;
  const parsed = parseDatabaseUrl(raw);
  if (!parsed.ok) throw new MissingConfigError('DATABASE_URL', parsed.reason);
  shared = createDb(parsed.url);
  return shared;
}

/**
 * Normaliza e valida a DATABASE_URL sem nunca devolver a senha em mensagens.
 * Tolera o que costuma vir num "colar" do painel: espaços/quebras de linha, aspas em volta
 * e o prefixo `DATABASE_URL=`. Sem isso o driver `pg` trata o texto como caminho relativo
 * e tenta conectar no host fictício "base" (ENOTFOUND base).
 */
export function parseDatabaseUrl(raw: string | undefined):
  { ok: true; url: string } | { ok: false; reason: string } {
  let v = (raw ?? '').trim();
  if (!v) return { ok: false, reason: 'vazia' };
  v = v.replace(/^DATABASE_URL\s*=\s*/, '').trim();
  if (/^(["'`]).*\1$/s.test(v)) v = v.slice(1, -1).trim();
  if (!/^postgres(ql)?:\/\//.test(v)) return { ok: false, reason: 'não começa com postgresql://' };
  let host: string;
  try { host = new URL(v).hostname; } catch { return { ok: false, reason: 'não é uma URL válida' }; }
  if (!host) return { ok: false, reason: 'sem host' };
  return { ok: true, url: v };
}

export function createDb(url: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString: url, max, application_name: 'nutra' });
  return { pool, end: () => pool.end() };
}

export class MissingConfigError extends Error {
  constructor(public readonly variable: string, public readonly reason = 'não configurada') {
    super(`Aguardando credenciais: variável ${variable} ${reason === 'não configurada' ? reason : `inválida (${reason})`}`);
  }
}

async function tx<T>(db: Db, setup: (c: Tx) => Promise<void>, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.pool.connect();
  try {
    await c.query('begin');
    await setup(c);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Executa como o usuário autenticado: papel `authenticated` + claims do JWT,
 * exatamente como o PostgREST do Supabase. Todas as políticas RLS valem.
 * `userId` DEVE vir de uma sessão validada no servidor (supabase.auth.getUser()).
 */
export function withUser<T>(db: Db, userId: string, fn: (c: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('userId inválido');
  return tx(db, async (c) => {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
    await c.query('set local role authenticated');
  }, fn);
}

/** Executa como serviço (workers, webhooks). Ignora RLS: usar só em código de servidor confiável. */
export function withService<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  return tx(db, async (c) => {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'service_role' })]);
    await c.query('set local role service_role');
  }, fn);
}

export { pg };
export { migrate } from "./migrate";
