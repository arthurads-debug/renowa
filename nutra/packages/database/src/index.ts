import pg from 'pg';

export type Tx = pg.PoolClient;
export interface Db { pool: pg.Pool; end(): Promise<void> }

let shared: Db | undefined;

/** Pool único por processo. DATABASE_URL = conexão do Supabase (pooler, modo transação). */
export function getDb(url = process.env.DATABASE_URL): Db {
  if (shared) return shared;
  if (!url) throw new MissingConfigError('DATABASE_URL');
  shared = createDb(url);
  return shared;
}

export function createDb(url: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString: url, max, application_name: 'nutra' });
  return { pool, end: () => pool.end() };
}

export class MissingConfigError extends Error {
  constructor(public readonly variable: string) { super(`Aguardando credenciais: variável ${variable} não configurada`); }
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
