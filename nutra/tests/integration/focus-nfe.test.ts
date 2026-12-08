import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { addMember, cancelNfe, createDemoOrganization, createOrganization, listInvoices, requestNfe, saveFiscalSettings } from '@nutra/domain';
import { asService, asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';
import { allocate, belemIso, buildNfePayload, HOMOLOG_NAME, parseFocusNfe, processNfe, type ServiceRun } from '../../apps/web/lib/focus-core';

const d = hasDb() ? describe : describe.skip;

/** Pedido de teste criado pelo mesmo caminho da AfterPay (cliente com CPF, endereço e itens). Dados fictícios de teste. */
const order = (code: string, over: Record<string, unknown> = {}) => ({
  code, author: { code: 'USRNFE01', role: 'producer' }, sub_author: null,
  customer: {
    code: `CLI${code}`, name: 'Cliente Teste Nota', document: '529.982.247-25', email: `nota.${code.toLowerCase()}@teste.local`, phone: '(91) 98888-1234',
    address: { line: 'Rua das Flores, 120', complement: 'Casa', neighborhood: 'Centro', city: 'Belém', state: 'PA', zip: '66010-000', country: 'BR' },
  },
  items: [{ product: { code: 'PRDNFE1', name: 'Produto Teste' }, offer: { code: 'OFR1', title: 'Kit 3', price_cents: 29700, number_of_items: 3 } }],
  amount_total_cents: 31700,
  ...over,
});

const FISCAL = {
  cnpj: '11.222.333/0001-81', state: 'PA', operation_nature: 'Venda de mercadoria', ncm: '2106.90.30', cfop_internal: '5102', cfop_interstate: '6102',
  icms_csosn: '102', icms_origin: '0', pis_cst: '49', cofins_cst: '49', unit: 'un', buyer_presence: '3', payment_code: '99', send_email: 'on',
};

type Item = { valor_bruto: number; valor_frete?: number; valor_desconto?: number; cfop?: string };
type Call = { method: string; url: string; body: Record<string, unknown>; auth: string | null };
const items = (b: Record<string, unknown>) => b.items as Item[];
const cents = (b: Record<string, unknown>) => items(b).reduce((t, i) => t + Math.round(i.valor_bruto * 100) + Math.round((i.valor_frete ?? 0) * 100) - Math.round((i.valor_desconto ?? 0) * 100), 0);
const pay = (b: Record<string, unknown>) => (b.formas_pagamento as Record<string, unknown>[])[0];
/** Focus falsa: responde conforme a rota; registra as chamadas. */
function fakeFocus(handler: (c: Call) => { status: number; body?: unknown }) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const c: Call = { method: init.method ?? 'GET', url: String(url), body: init.body ? JSON.parse(String(init.body)) : {},
      auth: new Headers(init.headers).get('authorization') };
    calls.push(c);
    const r = handler(c);
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const authorized = (ref: string, numero: number) => ({
  cnpj_emitente: '11222333000181', ref, status: 'autorizado', status_sefaz: '100', mensagem_sefaz: 'Autorizado o uso da NF-e',
  chave_nfe: `NFe15261211222333000181550010000000${String(numero).padStart(3, '0')}123456789`,
  numero: String(numero), serie: '1',
  caminho_xml_nota_fiscal: `/arquivos/11222333000181/202612/XMLs/${ref}-nfe.xml`, caminho_danfe: `/arquivos/11222333000181/202612/DANFEs/${ref}.pdf`,
});

d('Notas fiscais pela Focus NFe (Postgres real)', () => {
  let db: Db; let org: string; let demo: string;
  let owner: { id: string; email: string }; let seller: { id: string; email: string };
  const run: ServiceRun = (fn) => asService(db, fn);
  const mkOrder = async (code: string, over: Record<string, unknown> = {}) => {
    await asService(db, (tx) => tx.query('select public.afterpay_apply($1,$2,$3,$4,$5,$6,$7)',
      [org, null, 'aprovado', JSON.stringify(order(code, over)), '{}', new Date(), false]));
    return (await db.pool.query('select id from public.orders where organization_id = $1 and external_code = $2', [org, code])).rows[0]!.id as string;
  };
  const emission = async (orderId: string) => (await db.pool.query('select * from public.nfe_emissions where order_id = $1 order by created_at desc limit 1', [orderId])).rows[0];
  /** Simula o tempo passando (a consulta só ocorre 15 s depois do envio). */
  const age = async (id: string) => {
    const c = await db.pool.connect();
    try { await c.query('begin'); await c.query("set local session_replication_role = replica");
      await c.query("update public.nfe_emissions set updated_at = now() - interval '1 minute' where id = $1", [id]); await c.query('commit'); }
    finally { c.release(); }
  };

  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'nfe-dono'); seller = await createUser(db, 'nfe-vend');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Notas teste', slug: uniqueSlug('nfe') }));
    await asUser(db, owner.id, (tx) => addMember(tx, org, { email: seller.email, role: 'seller' }));
    demo = await asUser(db, owner.id, (tx) => createDemoOrganization(tx));
  });
  afterAll(() => db.end());

  it('token vai para o Vault; a tela só vê se existe; vendedor e demonstração não conectam; credencial só para o serviço', async () => {
    await asUser(db, owner.id, (tx) => tx.query('select public.focus_save($1,$2,$3)', [org, 'homologacao', 'tokenHomologacaoTeste123']));
    const st = await asUser(db, owner.id, async (tx) => (await tx.query('select public.focus_status($1) s', [org])).rows[0]!.s);
    expect(st).toMatchObject({ has_token: true, environment: 'homologacao', has_settings: false });
    expect(JSON.stringify(st)).not.toContain('tokenHomologacao');
    await expect(asUser(db, seller.id, (tx) => tx.query('select public.focus_save($1,$2,$3)', [org, 'producao', 'tokenDoVendedor123456']))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.focus_save($1,$2,$3)', [demo, 'homologacao', 'tokenDemoTeste1234567']))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select public.focus_save($1,$2,$3)', [org, 'homologacao', 'token com espaço 12345']))).rejects.toThrow(/token inválido/);
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from public.focus_credentials($1)', [org]))).rejects.toThrow();
    await expect(asUser(db, owner.id, (tx) => tx.query('select * from public.nfe_claim_work(5)'))).rejects.toThrow();
    const cred = await asService(db, async (tx) => (await tx.query('select * from public.focus_credentials($1)', [org])).rows[0]);
    expect(cred).toEqual({ token: 'tokenHomologacaoTeste123', environment: 'homologacao' });
  });

  it('sem dados fiscais, sem CPF ou sem endereço a nota nem é pedida (mensagem clara)', async () => {
    const ok = await mkOrder('ORDNFE01');
    await expect(asUser(db, owner.id, (tx) => requestNfe(tx, org, ok))).rejects.toThrow(/dados fiscais/);
    await expect(asUser(db, owner.id, (tx) => saveFiscalSettings(tx, org, { ...FISCAL, ncm: '123' }))).rejects.toThrow(/NCM/);
    await expect(asUser(db, seller.id, (tx) => saveFiscalSettings(tx, org, FISCAL))).rejects.toThrow();
    await asUser(db, owner.id, (tx) => saveFiscalSettings(tx, org, FISCAL));
    const s = (await db.pool.query('select * from public.fiscal_settings where organization_id = $1', [org])).rows[0];
    expect(s).toMatchObject({ cnpj: '11222333000181', ncm: '21069030', unit: 'UN', icms_csosn: '102', send_email: true });

    const noCpf = await mkOrder('ORDNFE02', { customer: { ...order('X').customer, code: 'CLINOCPF', document: null, email: 'semcpf@teste.local', phone: '(91) 97777-0000' } });
    await expect(asUser(db, owner.id, (tx) => requestNfe(tx, org, noCpf))).rejects.toThrow(/CPF/);
    const noAddr = await mkOrder('ORDNFE03', { customer: { ...order('X').customer, code: 'CLINOADDR', document: '111.444.777-35', email: 'semend@teste.local', phone: '(91) 96666-0000', address: null } });
    await expect(asUser(db, owner.id, (tx) => requestNfe(tx, org, noAddr))).rejects.toThrow(/endereço/);
    await expect(asUser(db, seller.id, (tx) => requestNfe(tx, org, ok))).rejects.toThrow();
  });

  it('homologação: envia, consulta e autoriza; nota de teste não entra nas notas emitidas', async () => {
    const oid = (await db.pool.query("select id from public.orders where organization_id = $1 and external_code = 'ORDNFE01'", [org])).rows[0]!.id;
    const eid = await asUser(db, owner.id, (tx) => requestNfe(tx, org, oid));
    await expect(asUser(db, owner.id, (tx) => requestNfe(tx, org, oid))).rejects.toThrow(/sendo emitida/);
    const e0 = await emission(oid);
    expect(e0).toMatchObject({ id: eid, status: 'queued', environment: 'homologacao' });
    expect(e0.ref).toMatch(/^NUTRA[A-F0-9]{20}$/);

    const focus = fakeFocus((c) => c.method === 'POST' ? { status: 202, body: { status: 'processando_autorizacao' } } : { status: 200, body: authorized(e0.ref, 7) });
    expect(await processNfe(run, focus.f)).toEqual({ done: 1, failed: 0 });
    const post = focus.calls[0]!;
    expect(post.url).toBe(`https://homologacao.focusnfe.com.br/v2/nfe?ref=${e0.ref}`);
    expect(post.auth).toBe(`Basic ${Buffer.from('tokenHomologacaoTeste123:').toString('base64')}`);
    expect(post.body).toMatchObject({ cnpj_emitente: '11222333000181', nome_destinatario: HOMOLOG_NAME, cpf_destinatario: '52998224725',
      local_destino: 1, consumidor_final: 1, presenca_comprador: 3, uf_destinatario: 'PA', cep_destinatario: '66010000',
      email_destinatario: 'nota.ordnfe01@teste.local' });
    expect(items(post.body)[0]).toMatchObject({ cfop: '5102', codigo_ncm: '21069030', icms_situacao_tributaria: '102', unidade_comercial: 'UN' });
    expect(cents(post.body)).toBe(31700);
    expect(pay(post.body)?.valor_pagamento).toBe(317);
    expect((await emission(oid)).status).toBe('processing');

    // a consulta só acontece depois de alguns segundos
    expect(await processNfe(run, focus.f)).toEqual({ done: 0, failed: 0 });
    await age(eid);
    await processNfe(run, focus.f);
    expect(focus.calls[1]).toMatchObject({ method: 'GET', url: `https://homologacao.focusnfe.com.br/v2/nfe/${e0.ref}` });
    const e1 = await emission(oid);
    expect(e1).toMatchObject({ status: 'authorized', number: '7', series: 1, invoice_id: null });
    expect(e1.danfe_path).toMatch(/^\/arquivos\//);
    expect((await asUser(db, owner.id, (tx) => listInvoices(tx, org))).length).toBe(0);
    const st = await asUser(db, owner.id, async (tx) => (await tx.query('select public.focus_status($1) s', [org])).rows[0]!.s);
    expect(st).toMatchObject({ authorized: 1, last_error: null });
    expect(st.last_ok_at).not.toBeNull();
  });

  it('produção: nota autorizada vira nota emitida (com DANFE); recusada mostra o motivo e reenvia com a mesma referência', async () => {
    await asUser(db, owner.id, (tx) => tx.query('select public.focus_save($1,$2,$3)', [org, 'producao', 'tokenProducaoTeste123456']));
    const oid = await mkOrder('ORDNFE04');
    await asUser(db, owner.id, (tx) => requestNfe(tx, org, oid));
    const e0 = await emission(oid);
    const reject = fakeFocus(() => ({ status: 422, body: { codigo: 'erro_validacao_schema', mensagem: 'Erro de validação', erros: [{ campo: 'codigo_ncm', mensagem: 'NCM inexistente' }] } }));
    await processNfe(run, reject.f);
    expect(reject.calls[0]!.url).toBe(`https://api.focusnfe.com.br/v2/nfe?ref=${e0.ref}`);
    expect(reject.calls[0]!.body).toMatchObject({ nome_destinatario: 'Cliente Teste Nota' });
    expect(await emission(oid)).toMatchObject({ status: 'error', message: 'Erro de validação · codigo_ncm: NCM inexistente' });

    expect(await asUser(db, owner.id, (tx) => requestNfe(tx, org, oid))).toBe(e0.id);
    const ok = fakeFocus((c) => ({ status: 201, body: authorized(c.url.split('ref=')[1]!, 15) }));
    await processNfe(run, ok.f);
    expect(ok.calls[0]!.url).toContain(`ref=${e0.ref}`);
    const e1 = await emission(oid);
    expect(e1).toMatchObject({ status: 'authorized', number: '15' });
    const inv = (await asUser(db, owner.id, (tx) => listInvoices(tx, org))).find((i) => i.orderId === oid)!;
    expect(inv).toMatchObject({ number: 15, series: 1, amountCents: 31700, status: 'issued', nfeId: e1.id });
    expect(inv.accessKey).toHaveLength(44);
    await expect(asUser(db, owner.id, (tx) => requestNfe(tx, org, oid))).rejects.toThrow(/já tem nota/);
  });

  it('cancelamento: pedido pelo usuário, enviado pela rotina; nota emitida fica cancelada', async () => {
    const oid = (await db.pool.query("select id from public.orders where organization_id = $1 and external_code = 'ORDNFE04'", [org])).rows[0]!.id;
    const e = await emission(oid);
    await expect(asUser(db, owner.id, (tx) => cancelNfe(tx, org, { emissionId: e.id, reason: 'curto' }))).rejects.toThrow(/motivo/);
    await asUser(db, owner.id, (tx) => cancelNfe(tx, org, { emissionId: e.id, reason: 'Pedido cancelado pelo cliente antes do envio' }));
    const refuse = fakeFocus(() => ({ status: 200, body: { status: 'erro_cancelamento', mensagem_sefaz: 'Rejeição: prazo de cancelamento superior ao previsto' } }));
    await processNfe(run, refuse.f);
    expect(refuse.calls[0]).toMatchObject({ method: 'DELETE', body: { justificativa: 'Pedido cancelado pelo cliente antes do envio' } });
    expect(await emission(oid)).toMatchObject({ status: 'authorized', cancel_state: null, message: 'Rejeição: prazo de cancelamento superior ao previsto' });

    await asUser(db, owner.id, (tx) => cancelNfe(tx, org, { emissionId: e.id, reason: 'Pedido cancelado pelo cliente antes do envio' }));
    const okc = fakeFocus(() => ({ status: 200, body: { status: 'cancelado', status_sefaz: '135', mensagem_sefaz: 'Evento registrado e vinculado a NF-e' } }));
    await processNfe(run, okc.f);
    expect(await emission(oid)).toMatchObject({ status: 'canceled', cancel_state: null });
    const inv = (await asUser(db, owner.id, (tx) => listInvoices(tx, org))).find((i) => i.orderId === oid)!;
    expect(inv).toMatchObject({ status: 'canceled', cancelReason: 'Pedido cancelado pelo cliente antes do envio' });
    // depois de cancelada, o pedido pode receber nota nova (com outra referência)
    const again = await asUser(db, owner.id, (tx) => requestNfe(tx, org, oid));
    expect(again).not.toBe(e.id);
  });

  it('token recusado (401) aparece na tela; Focus fora do ar volta para a fila', async () => {
    const oid = await mkOrder('ORDNFE05');
    await asUser(db, owner.id, (tx) => requestNfe(tx, org, oid));
    const down = fakeFocus(() => ({ status: 503 }));
    await processNfe(run, down.f);
    expect((await emission(oid)).status).toBe('queued');
    const denied = fakeFocus(() => ({ status: 401 }));
    await processNfe(run, denied.f);
    expect((await emission(oid)).status).toBe('error');
    const st = await asUser(db, owner.id, async (tx) => (await tx.query('select public.focus_status($1) s', [org])).rows[0]!.s);
    expect(st.last_error).toMatch(/recusou o token/);
    // desconectar com nota pendente é bloqueado; sem pendência, apaga o token
    await asUser(db, owner.id, (tx) => tx.query('select public.focus_disconnect($1)', [org]));
    const cred = await asService(db, async (tx) => (await tx.query('select * from public.focus_credentials($1)', [org])).rows);
    expect(cred).toHaveLength(0);
  });
});

describe('Focus NFe: montagem da nota (sem banco)', () => {
  it('reparte centavos sem perder nenhum', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([33, 33, 34]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    expect(allocate(7, [0, 0])).toEqual([0, 0]);
  });
  it('data no fuso de Belém', () => {
    expect(belemIso(new Date('2026-12-08T15:04:05Z'))).toBe('2026-12-08T12:04:05-03:00');
  });
  it('outro estado usa o CFOP interestadual; desconto e frete fecham com o total do pedido', () => {
    const p = buildNfePayload({
      environment: 'producao',
      order: { number: 1, subtotal_cents: 30000, discount_cents: 1000, shipping_cents: 1500, total_cents: 30500, received: true },
      customer: { name: 'Fulano', cpf: '52998224725', email: null, phone: '+5591988881234' },
      address: { street: 'Av. Brasil', number: '', district: 'Centro', city: 'São Paulo', state: 'SP', zip: '01000-000' },
      items: [{ description: 'Kit A', quantity: 2, unit_price_cents: 10000, total_cents: 20000, code: 'A' }, { description: 'Kit B', quantity: 1, unit_price_cents: 10000, total_cents: 10000, code: 'B' }],
      settings: { ...FISCAL, cnpj: '11222333000181', ncm: '21069030', unit: 'UN', icms_origin: 0, buyer_presence: 2, send_email: true },
    });
    expect(p).toMatchObject({ local_destino: 2, numero_destinatario: 'S/N', telefone_destinatario: '91988881234', presenca_comprador: 2 });
    expect(p.email_destinatario).toBeUndefined();
    expect(items(p).map((i) => i.cfop)).toEqual(['6102', '6102']);
    expect(cents(p)).toBe(30500);
    expect(pay(p)).toMatchObject({ indicador_pagamento: 0, forma_pagamento: '99', valor_pagamento: 305 });
  });
  it('lê a resposta da Focus', () => {
    expect(parseFocusNfe({ status: 'processando_autorizacao' })).toEqual({ status: 'processing' });
    expect(parseFocusNfe({ status: 'erro_autorizacao', mensagem_sefaz: 'Rejeição: Total da NF difere', erros: [{ codigo: '', mensagem: 'Rejeição: Total da NF difere' }] }))
      .toEqual({ status: 'error', message: 'Rejeição: Total da NF difere' });
    expect(parseFocusNfe({ status: 'autorizado', chave_nfe: 'NFe' + '1'.repeat(44), numero: '3', serie: '2', caminho_danfe: '/arquivos/x.pdf' }))
      .toMatchObject({ status: 'authorized', accessKey: '1'.repeat(44), number: 3, series: 2, danfePath: '/arquivos/x.pdf', xmlPath: null });
  });
});
