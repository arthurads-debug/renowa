import { readdirSync, writeFileSync } from 'node:fs';
import { rbacSeedSql } from '../packages/shared/src/rbac';

/**
 * Escreve a semente do RBAC na migration de semente MAIS NOVA (`*_rbac_seed*.sql`).
 * As antigas já foram aplicadas em produção e não mudam: para publicar permissões novas, crie antes uma migration
 * vazia com nome `<timestamp>_rbac_seed_<assunto>.sql` e rode este script (ela recebe a semente completa e idempotente).
 */
const dir = new URL('../supabase/migrations/', import.meta.url);
const latest = readdirSync(dir).filter((f) => /_rbac_seed.*\.sql$/.test(f)).sort().at(-1);
if (!latest) throw new Error('nenhuma migration de semente do RBAC encontrada');
const out = new URL(latest, dir);
writeFileSync(out, rbacSeedSql());
console.log('gerado', out.pathname);
