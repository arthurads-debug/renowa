import { inject } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createDb, withService, withUser, type Db } from '@nutra/database';

export const dbUrl = () => inject('dbUrl');
export const hasDb = () => Boolean(inject('dbUrl'));

export function testDb(): Db { return createDb(dbUrl(), 5); }

/** Cria usuário em auth.users (o gatilho cria o profile). Apenas teste local. */
export async function createUser(db: Db, label = 'u'): Promise<{ id: string; email: string }> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.local`;
  const { rows } = await withService(db, (tx) => tx.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email]));
  return { id: rows[0]!.id, email };
}

export const asUser = withUser;
export const asService = withService;
export const uniqueSlug = (p = 'org') => `${p}-${randomUUID().slice(0, 8)}`;
