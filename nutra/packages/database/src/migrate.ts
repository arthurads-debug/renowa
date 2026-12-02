import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';

/**
 * Runner de migrations para DEV/TESTE local. Em produção use `supabase db push`
 * (as mesmas pastas supabase/migrations). `withCompat` aplica supabase/local/*.
 */
export async function migrate(client: pg.Client | pg.PoolClient, root: string, opts: { withCompat?: boolean } = {}): Promise<string[]> {
  const applied: string[] = [];
  if (opts.withCompat) {
    const dir = join(root, 'supabase/local');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files.filter((f) => !f.startsWith('99_'))) await client.query(readFileSync(join(dir, f), 'utf8'));
  }
  await client.query(`create table if not exists public._nutra_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await client.query<{ name: string }>('select name from public._nutra_migrations')).rows.map((r) => r.name));
  const dir = join(root, 'supabase/migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await client.query('begin');
    try {
      await client.query(readFileSync(join(dir, f), 'utf8'));
      await client.query('insert into public._nutra_migrations (name) values ($1)', [f]);
      await client.query('commit');
      applied.push(f);
    } catch (e) {
      await client.query('rollback');
      throw new Error(`migration ${f} falhou: ${(e as Error).message}`);
    }
  }
  if (opts.withCompat) {
    const ldir = join(root, 'supabase/local');
    for (const f of readdirSync(ldir).filter((f) => f.startsWith('99_'))) await client.query(readFileSync(join(ldir, f), 'utf8'));
  }
  return applied;
}
