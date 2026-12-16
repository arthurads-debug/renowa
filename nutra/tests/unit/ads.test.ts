import { describe, expect, it, vi } from 'vitest';
import { decimalToCents, microsToCents, googleAds, metaAds } from '@nutra/integrations';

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
      if (url.includes('/campaigns')) return reply({ data: [{ id: '11', name: 'A', effective_status: 'ACTIVE' }, { id: '12', name: 'B', effective_status: 'PAUSED' }, { id: 'x y', name: 'inválida' }], paging: {} });
      if (!url.includes('after=')) return reply({ data: [{ campaign_id: '11', campaign_name: 'A', adset_id: '21', adset_name: 'Público', ad_id: '31', ad_name: 'Vídeo', spend: '10.5', impressions: '100', clicks: '5', inline_link_clicks: '4', account_currency: 'BRL', date_start: '2026-12-01' }], paging: { cursors: { after: 'C2' }, next: 'https://next' } });
      return reply({ data: [{ campaign_id: '12', campaign_name: 'B', spend: '0.99', impressions: '7', clicks: '0', account_currency: 'BRL', date_start: '2026-12-02' }], paging: {} });
    }) as unknown as typeof fetch;
    const r = await metaAds.metaDaily(app, 'tok', '123', '2026-12-01', '2026-12-02', f);
    expect(r.currency).toBe('BRL');
    expect(r.rows).toEqual([
      { day: '2026-12-01', campaignId: '11', campaignName: 'A', spendCents: 1050, impressions: 100, clicks: 5, linkClicks: 4, conversations: 0, adId: '31', adName: 'Vídeo', adsetId: '21', adsetName: 'Público' },
      { day: '2026-12-02', campaignId: '12', campaignName: 'B', spendCents: 99, impressions: 7, clicks: 0, linkClicks: 0, conversations: 0, adId: null, adName: null, adsetId: null, adsetName: null },
    ]);
    expect(calls[0]).toContain('/act_123/insights');
    expect(calls[0]).toContain('appsecret_proof=');
    expect(calls[0]).toContain('time_increment=1');
    expect(new URL(calls[0]!).searchParams.get('use_unified_attribution_setting')).toBe('true'); // mesma atribuição do Gerenciador
    expect(new URL(calls[0]!).searchParams.get('level')).toBe('ad');
    expect(new URL(calls[0]!).searchParams.get('fields')).toContain('ad_id,ad_name');
    expect(new URL(calls[0]!).searchParams.get('fields')).toContain('inline_link_clicks');
    // status de cada campanha (effective_status), igual ao Gerenciador
    const camp = calls.find((c) => c.includes('/act_123/campaigns'))!;
    expect(new URL(camp).searchParams.get('fields')).toBe('id,name,effective_status');
    expect(r.campaigns).toEqual([{ id: '11', name: 'A', status: 'ACTIVE' }, { id: '12', name: 'B', status: 'PAUSED' }]);
  });
  it('conversas iniciadas vêm de actions (messaging_conversation_started_7d)', async () => {
    const f = (async (url: string) => {
      if (url.includes('/campaigns')) return reply({ data: [], paging: {} });
      expect(new URL(url).searchParams.get('fields')).toContain('actions');
      return reply({ data: [{ campaign_id: '11', campaign_name: 'A', ad_id: '31', ad_name: 'CR [AB12C]', spend: '38.63', impressions: '2000', clicks: '60', account_currency: 'BRL', date_start: '2026-12-10',
        actions: [{ action_type: 'link_click', value: '60' }, { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '9' }, { action_type: 'onsite_conversion.messaging_first_reply', value: '8' }] }], paging: {} });
    }) as unknown as typeof fetch;
    const r = await metaAds.metaDaily(app, 'tok', '123', '2026-12-10', '2026-12-10', f);
    expect(r.rows[0]).toMatchObject({ spendCents: 3863, conversations: 9 });
    expect(metaAds.metaConversations(undefined)).toBe(0);
    expect(metaAds.metaConversations([{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: 'x' }])).toBe(0);
  });
  it('sem detalhe por anúncio: pede por campanha', async () => {
    const levels: string[] = [];
    const f = (async (url: string) => {
      if (url.includes('/campaigns')) return reply({ data: [], paging: {} });
      const level = new URL(url).searchParams.get('level')!; levels.push(level);
      if (level === 'ad') return reply({ data: [], paging: {} });
      return reply({ data: [{ campaign_id: '11', campaign_name: 'A', spend: '300.00', impressions: '900', clicks: '40', account_currency: 'BRL', date_start: '2026-12-09' }], paging: {} });
    }) as unknown as typeof fetch;
    const r = await metaAds.metaDaily(app, 'tok', '123', '2026-11-10', '2026-12-09', f);
    expect(levels).toEqual(['ad', 'campaign']);
    expect(r.rows).toEqual([{ day: '2026-12-09', campaignId: '11', campaignName: 'A', spendCents: 30000, impressions: 900, clicks: 40, linkClicks: 0, conversations: 0, adId: null, adName: null, adsetId: null, adsetName: null }]);
    expect(r.emptyReason).toBeNull();
  });
  it('rápido (a cada minuto): sem entrega ainda não faz consultas extras nem grava motivo', async () => {
    const levels: string[] = [];
    const f = (async (url: string) => { if (url.includes('/insights')) levels.push(new URL(url).searchParams.get('level')!); return reply({ data: [], paging: {} }); }) as unknown as typeof fetch;
    const r = await metaAds.metaDaily(app, 'tok', '123', '2026-12-09', '2026-12-10', f, { quick: true });
    expect(levels).toEqual(['ad']);
    expect(r).toMatchObject({ rows: [], emptyReason: null });
  });
  it('importação vazia explica: último gasto antes do período ou nenhum gasto', async () => {
    const months = (data: unknown[]) => (async (url: string) => {
      const q = new URL(url).searchParams;
      if (q.get('level') !== 'account') return reply({ data: [], paging: {} });
      expect(q.get('date_preset')).toBe('maximum');
      expect(q.get('time_increment')).toBe('monthly');
      return reply({ data, paging: {} });
    }) as unknown as typeof fetch;
    const old = await metaAds.metaDaily(app, 'tok', '123', '2026-11-10', '2026-12-09',
      months([{ spend: '50.00', date_start: '2026-08-01', date_stop: '2026-08-31' }, { spend: '0', date_start: '2026-09-01', date_stop: '2026-09-30' }]));
    expect(old.rows).toEqual([]);
    expect(old.emptyReason).toContain('31/08/2026');
    const none = await metaAds.metaDaily(app, 'tok', '123', '2026-11-10', '2026-12-09', months([]));
    expect(none.emptyReason).toMatch(/nenhum gasto/);
  });
  it('login feito com o app anterior (appsecret_proof inválido) pede para conectar de novo', async () => {
    const f = (async () => reply({ error: { code: 100, message: 'Invalid appsecret_proof provided in the API argument' } }, 400)) as unknown as typeof fetch;
    await expect(metaAds.metaListAccounts(app, 'tok', f)).rejects.toThrow(/app anterior.*Conectar com o Facebook/);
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

describe('teste do app antes de ativar', () => {
  const resp = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  it('Meta: token do app + nome; chave errada vira mensagem clara', async () => {
    const f = vi.fn().mockResolvedValueOnce(resp(200, { access_token: '123|abc', token_type: 'bearer' })).mockResolvedValueOnce(resp(200, { name: 'Renowa Nutra', id: '123' }));
    expect(await metaAds.metaAppCheck('123456', 'segredo', 'v26.0', f as unknown as typeof fetch)).toEqual({ name: 'Renowa Nutra' });
    const url = String(f.mock.calls[0]![0]);
    expect(url).toContain('grant_type=client_credentials');
    expect(url).toContain('/v26.0/oauth/access_token');
    const bad = vi.fn().mockResolvedValue(resp(400, { error: { code: 1, message: 'Error validating client secret.' } }));
    await expect(metaAds.metaAppCheck('123456', 'errado', 'v26.0', bad as unknown as typeof fetch)).rejects.toThrow(/recusou/);
  });
  it('Google: invalid_grant confirma o cliente; invalid_client recusa; outro erro não confirma', async () => {
    const ok = vi.fn().mockResolvedValue(resp(400, { error: 'invalid_grant' }));
    await expect(googleAds.googleClientCheck('a.apps.googleusercontent.com', 's', ok as unknown as typeof fetch)).resolves.toBeUndefined();
    const bad = vi.fn().mockResolvedValue(resp(401, { error: 'invalid_client' }));
    await expect(googleAds.googleClientCheck('a.apps.googleusercontent.com', 's', bad as unknown as typeof fetch)).rejects.toThrow(/recusou/);
    const odd = vi.fn().mockResolvedValue(resp(500, {}));
    await expect(googleAds.googleClientCheck('a.apps.googleusercontent.com', 's', odd as unknown as typeof fetch)).rejects.toThrow(/confirmar/);
  });
});
