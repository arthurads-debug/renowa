import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { startPg, type PgServer } from './pg-server';
import { migrate } from '../../packages/database/src/migrate';

let server: PgServer | null = null;

export default async function setup({ provide }: { provide: (k: string, v: string) => void }) {
  server = startPg();
  if (!server) { provide('dbUrl', ''); return; }
  const c = new pg.Client({ connectionString: server.url });
  await c.connect();
  await migrate(c, fileURLToPath(new URL('../..', import.meta.url)), { withCompat: true });
  await c.end();
  provide('dbUrl', server.url);
  return () => server?.stop();
}

declare module 'vitest' { export interface ProvidedContext { dbUrl: string } }
