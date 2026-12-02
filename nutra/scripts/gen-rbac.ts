import { writeFileSync } from 'node:fs';
import { rbacSeedSql } from '../packages/shared/src/rbac';
const out = new URL('../supabase/migrations/20261202000200_rbac_seed.sql', import.meta.url);
writeFileSync(out, rbacSeedSql());
console.log('gerado', out.pathname);
