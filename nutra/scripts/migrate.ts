// Aplica migrations num Postgres LOCAL de desenvolvimento (com a camada de compatibilidade Supabase).
// Para Supabase real: `supabase db push` (ver DEPLOYMENT.md).
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { migrate } from '../packages/database/src/migrate';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Defina DATABASE_URL (Postgres local de desenvolvimento).'); process.exit(1); }
if (!/localhost|127\.0\.0\.1/.test(url)) { console.error('Este script só roda contra Postgres local. Use `supabase db push` para o Supabase.'); process.exit(1); }
const c = new pg.Client({ connectionString: url });
await c.connect();
const applied = await migrate(c, fileURLToPath(new URL('..', import.meta.url)), { withCompat: true });
console.log(applied.length ? `aplicadas: ${applied.join(', ')}` : 'nada a aplicar');
await c.end();
