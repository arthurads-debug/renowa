import { describe, expect, it } from 'vitest';
import { decimalToCents, microsToCents, googleAds, metaAds, secrets } from '@nutra/integrations';

const key = Buffer.alloc(32, 7);

describe('segredos (AES-256-GCM) e state do OAuth', () => {
  it('cifra e decifra; cifra diferente a cada vez; adulteração falha', () => {
    const a = secrets.encryptSecret('token-de-teste', key);
    const b = secrets.encryptSecret('token-de-teste', key);
    expect(a).not.toBe(b);
    expect(a).not.toContain('token-de-teste');
    expect(secrets.decryptSecret(a, key)).toBe('token-de-teste');
    const parts = a.split('.'); parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith('AA') ? 'BB' : 'AA');
    expect(() => secrets.decryptSecret(parts.join('.'), key)).toThrow();
    expect(() => secrets.decryptSecret(a, Buffer.alloc(32, 8))).toThrow();
  });
  it('aceita chave de 32 bytes em base64 ou hex e recusa o resto', () => {
    expect(secrets.parseKey(key.toString('base64'))?.equals(key)).toBe(true);
    expect(secrets.parseKey(key.toString('hex'))?.equals(key)).toBe(true);
    expect(secrets.parseKey('curta')).toBeNull();
    expect(secrets.parseKey('')).toBeNull();
  });
  it('state assinado: válido, adulterado, vencido', () => {
    const s = secrets.signState({ p: 'meta', o: 'org', exp: Date.now() + 1000 }, key);
    expect(secrets.verifyState<{ p: string; exp: number }>(s, key)?.p).toBe('meta');
    expect(secrets.verifyState(s.replace(/^./, (c) => (c === 'e' ? 'f' : 'e')), key)).toBeNull();
    expect(secrets.verifyState(s, Buffer.alloc(32, 1))).toBeNull();
    expect(secrets.verifyState(secrets.signState({ exp: Date.now() - 1 }, key), key)).toBeNull();
  });
});

describe('valores das plataformas → centavos', () => {
  it('Meta: texto decimal sem erro de ponto flutuante', () => {
    expect(decimalToCents('5339.5')).toBe(533950);
    expect(decimalToCents('0.1')).toBe(10);
    expect(decimalToCents('12.345')).toBe(1235);
    expect(decimalToCents('12')).toBe(1200);
    expect(decimalToCents('abc')).toBe(0);
  });
  it('Google: micros (int64 em texto)', () => {
    expect(microsToCents('1234560000')).toBe(123456);
    expect(microsToCents('5000')).toBe(1);
    expect(microsToCents('4999')).toBe(0);
    expect(microsToCents('99999999999999999')).toBe(10000000000000);
  });
});

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Meta Ads (respostas simuladas)', () => {
  const app = { appId: '1', appSecret: 's', version: 'v26.0' };
  it('monta a URL de login com state e escopo ads_read', () => {
    const u = new URL(metaAds.metaAuthUrl(app, 'https://x/nutra/api/oauth/meta', 'ST'));
    expect(u.pathname).toBe('/v26.0/dialog/oauth');
    expect(u.searchParams.get('state')).toBe('ST');
    expect(u.searchParams.get('scope')).toBe('ads_read');
  });
  it('insights diários com paginação, appsecret_proof e moeda', async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      if (!url.includes('after=')) return reply({ data: [{ campaign_id: '11', campaign_name: 'A', spend: '10.5', impressions: '100', clicks: '5', account_currency: 'BRL', date_start: '2026-12-01' }], paging: { cursors: { after: 'C2' }, next: 'https://next' } });
      return reply({ data: [{ campaign_id: '12', campaign_name: 'B', spend: '0.99', impressions: '7', clicks: '0', account_currency: 'BRL', date_start: '2026-12-02' }], paging: {} });
    }) as unknown as typeof fetch;
    const r = await metaAds.metaDaily(app, 'tok', '123', '2026-12-01', '2026-12-02', f);
    expect(r.currency).toBe('BRL');
    expect(r.rows).toEqual([
      { day: '2026-12-01', campaignId: '11', campaignName: 'A', spendCents: 1050, impressions: 100, clicks: 5 },
      { day: '2026-12-02', campaignId: '12', campaignName: 'B', spendCents: 99, impressions: 7, clicks: 0 },
    ]);
    expect(calls[0]).toContain('/act_123/insights');
    expect(calls[0]).toContain('appsecret_proof=');
    expect(calls[0]).toContain('time_increment=1');
  });
  it('token expirado vira mensagem clara', async () => {
    const f = (async () => reply({ error: { code: 190, message: 'expired' } }, 400)) as unknown as typeof fetch;
    await expect(metaAds.metaListAccounts(app, 'tok', f)).rejects.toThrow(/expirou/);
  });
});

describe('Google Ads (respostas simuladas)', () => {
  const app = { clientId: 'c', clientSecret: 's', developerToken: null, version: 'v26' };
  it('URL de login offline com escopo adwords', () => {
    const u = new URL(googleAds.googleAuthUrl(app, 'https://x/cb', 'ST'));
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/adwords');
  });
  it('lista contas diretas e sob gerente (sem developer-token quando ausente)', async () => {
    const seen: Record<string, string>[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      if (url.endsWith('customers:listAccessibleCustomers')) return reply({ resourceNames: ['customers/100', 'customers/200'] });
      if (url.includes('/customers/100/')) return reply({ results: [{ customerClient: { id: '100', descriptiveName: 'Direta', manager: false, currencyCode: 'BRL', status: 'ENABLED' } }] });
      return reply({ results: [
        { customerClient: { id: '200', descriptiveName: 'MCC', manager: true } },
        { customerClient: { id: '300', descriptiveName: 'Filha', manager: false, currencyCode: 'BRL', status: 'ENABLED' } },
      ] });
    }) as unknown as typeof fetch;
    const list = await googleAds.googleListAccounts(app, 'AT', f);
    expect(list).toEqual([
      { id: '100', name: 'Direta', currency: 'BRL', status: 'Ativa', managerId: null },
      { id: '300', name: 'Filha', currency: 'BRL', status: 'Ativa', managerId: '200' },
    ]);
    expect(seen.every((h) => !('developer-token' in h))).toBe(true);
  });
  it('investimento diário em micros, com login-customer-id do gerente', async () => {
    const heads: Record<string, string>[] = [];
    const f = (async (_url: string, init?: RequestInit) => {
      heads.push(init?.headers as Record<string, string>);
      const q = JSON.parse(String(init?.body)).query as string;
      if (q.includes('FROM customer ')) return reply({ results: [{ customer: { currencyCode: 'BRL' } }] });
      return reply({ results: [{ segments: { date: '2026-12-01' }, campaign: { id: '9', name: 'Pesquisa' }, metrics: { costMicros: '25500000', impressions: '40', clicks: '3' } }] });
    }) as unknown as typeof fetch;
    const r = await googleAds.googleDaily(app, 'AT', '300', '200', '2026-12-01', '2026-12-01', f);
    expect(r).toEqual({ currency: 'BRL', rows: [{ day: '2026-12-01', campaignId: '9', campaignName: 'Pesquisa', spendCents: 2550, impressions: 40, clicks: 3 }] });
    expect(heads.every((h) => h['login-customer-id'] === '200')).toBe(true);
  });
  it('erro de acesso de teste vira orientação', () => {
    expect(googleAds.explainGoogle('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION')).toMatch(/Explorer/);
    expect(googleAds.explainGoogle('invalid_grant')).toMatch(/Conecte de novo/);
  });
});
