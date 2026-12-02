import { describe, expect, it } from 'vitest';
import { parseDatabaseUrl } from '../../packages/database/src/index';

const good = 'postgresql://nutra_app.ref:s3nh4-x@aws-0-sa-east-1.pooler.supabase.com:6543/postgres';

describe('parseDatabaseUrl', () => {
  it('aceita a URL do pooler como está', () => {
    expect(parseDatabaseUrl(good)).toEqual({ ok: true, url: good });
  });
  it('tolera espaços, quebra de linha, aspas e o prefixo DATABASE_URL= de um colar', () => {
    for (const v of [` ${good}\n`, `"${good}"`, `'${good}'`, `DATABASE_URL=${good}`, `DATABASE_URL="${good}"`]) {
      expect(parseDatabaseUrl(v)).toEqual({ ok: true, url: good });
    }
  });
  it('recusa valores que fariam o pg conectar no host fictício "base", sem expor a senha', () => {
    expect(parseDatabaseUrl(undefined)).toEqual({ ok: false, reason: 'vazia' });
    expect(parseDatabaseUrl('s3nh4-x')).toEqual({ ok: false, reason: 'não começa com postgresql://' });
    const r = parseDatabaseUrl('postgresql://');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).not.toContain('s3nh4');
  });
});
