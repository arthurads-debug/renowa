// Sobe um Postgres efêmero (initdb + pg_ctl) para testes de integração.
// Usa TEST_DATABASE_URL se definido; senão procura binários do Postgres no PATH.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PgServer { url: string; stop(): void }

function bin(name: string): string | null {
  for (const dir of [process.env.PG_BIN, '/opt/homebrew/bin', '/usr/local/bin', '/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin', '/usr/bin']) {
    if (!dir) continue;
    const p = join(dir, name);
    if (spawnSync(p, ['--version']).status === 0) return p;
  }
  return null;
}

export function startPg(): PgServer | null {
  if (process.env.TEST_DATABASE_URL) return { url: process.env.TEST_DATABASE_URL, stop() {} };
  const initdb = bin('initdb'); const pgctl = bin('pg_ctl');
  if (!initdb || !pgctl) return null;
  const dir = mkdtempSync(join(tmpdir(), 'nutra-pg-'));
  const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
  const port = 55000 + Math.floor(Math.random() * 5000);
  execFileSync(initdb, ['-D', join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'ignore', env });
  execFileSync(pgctl, ['-D', join(dir, 'data'), '-o', `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`, '-l', join(dir, 'log'), '-w', 'start'], { stdio: 'ignore', env });
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    stop() {
      try { execFileSync(pgctl, ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' }); } catch { /* já parado */ }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
