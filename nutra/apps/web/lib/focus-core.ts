import type { Tx } from '@nutra/database';
import { focusCredentials, focusMark, nfeApply, nfeClaimWork, type FocusEnv, type NfeResult, type NfeWork } from '@nutra/domain';

/**
 * Focus NFe — NF-e modelo 55. Documentação oficial lida em 08/12/2026 (ver INTEGRATIONS.md):
 * - Autenticação HTTP Basic: token como usuário, senha vazia. Token diferente por ambiente.
 * - POST /v2/nfe?ref=REF (201 autorizada | 202 processando); GET /v2/nfe/REF; DELETE /v2/nfe/REF {justificativa 15–255}.
 * - ref só com letras e números; rejeitada pode ser reenviada com a mesma ref; autorizada não se reutiliza.
 * - Limite: 100 requisições por minuto por token (429).
 * - Emitente: endereço e regime vêm do cadastro da empresa na Focus quando omitidos.
 */
export const FOCUS_HOST: Record<FocusEnv, string> = {
  producao: 'https://api.focusnfe.com.br',
  homologacao: 'https://homologacao.focusnfe.com.br',
};
export const HOMOLOG_NAME = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
export type ServiceRun = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
const reais = (c: number) => Number((c / 100).toFixed(2));
const onlyDigits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');

/** Reparte `total` centavos entre os pesos, sem perder nenhum centavo (o resto vai para o último). */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const out = weights.map((w) => Math.floor((total * w) / sum));
  out[out.length - 1]! += total - out.reduce((a, b) => a + b, 0);
  return out;
}

/** Data e hora de emissão no fuso de Belém (UTC−3, sem horário de verão). */
export function belemIso(now: Date): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 19) + '-03:00';
}

/** Dados do pedido (nfe_payload_data) → JSON da NF-e da Focus. */
export function buildNfePayload(d: Obj, now = new Date()): Obj {
  const s = d.settings as Obj; const o = d.order as Obj; const c = d.customer as Obj; const a = (d.address ?? {}) as Obj;
  const items = Array.isArray(d.items) ? (d.items as Obj[]) : [];
  const itemsSum = items.reduce((t, i) => t + Number(i.total_cents), 0);
  const freight = Number(o.shipping_cents ?? 0);
  const total = Number(o.total_cents);
  // o total da nota tem de bater com o do pedido: diferença vira desconto (ou outras despesas)
  const gap = itemsSum + freight - total;
  const weights = items.map((i) => Number(i.total_cents));
  const disc = allocate(Math.max(0, gap), weights);
  const other = allocate(Math.max(0, -gap), weights);
  const fr = allocate(freight, weights);
  const interstate = String(a.state ?? '').toUpperCase() !== s.state;
  const phone = onlyDigits(c.phone).replace(/^55(?=\d{10,11}$)/, '');
  const homolog = d.environment !== 'producao';
  return {
    natureza_operacao: s.operation_nature,
    data_emissao: belemIso(now),
    tipo_documento: 1,
    finalidade_emissao: 1,
    cnpj_emitente: s.cnpj,
    local_destino: interstate ? 2 : 1,
    consumidor_final: 1,
    presenca_comprador: Number(s.buyer_presence),
    modalidade_frete: 0,
    nome_destinatario: homolog ? HOMOLOG_NAME : String(c.name).slice(0, 60),
    cpf_destinatario: onlyDigits(c.cpf),
    indicador_inscricao_estadual_destinatario: 9,
    logradouro_destinatario: String(a.street ?? '').slice(0, 60),
    numero_destinatario: String(a.number ?? '').trim().slice(0, 60) || 'S/N',
    ...(a.complement ? { complemento_destinatario: String(a.complement).slice(0, 60) } : {}),
    bairro_destinatario: String(a.district ?? '').slice(0, 60),
    municipio_destinatario: String(a.city ?? '').slice(0, 60),
    uf_destinatario: String(a.state ?? '').toUpperCase(),
    ...(onlyDigits(a.zip).length === 8 ? { cep_destinatario: onlyDigits(a.zip) } : {}),
    ...(phone.length >= 6 && phone.length <= 14 ? { telefone_destinatario: phone } : {}),
    ...(s.send_email && c.email ? { email_destinatario: String(c.email).slice(0, 60) } : {}),
    items: items.map((i, n) => ({
      numero_item: n + 1,
      codigo_produto: String(i.code ?? 'ITEM').slice(0, 60),
      descricao: String(i.description).slice(0, 120),
      cfop: interstate ? s.cfop_interstate : s.cfop_internal,
      unidade_comercial: s.unit,
      quantidade_comercial: Number(i.quantity),
      valor_unitario_comercial: reais(Number(i.unit_price_cents)),
      valor_bruto: reais(Number(i.total_cents)),
      unidade_tributavel: s.unit,
      quantidade_tributavel: Number(i.quantity),
      valor_unitario_tributavel: reais(Number(i.unit_price_cents)),
      codigo_ncm: s.ncm,
      ...(fr[n] ? { valor_frete: reais(fr[n]!) } : {}),
      ...(disc[n] ? { valor_desconto: reais(disc[n]!) } : {}),
      ...(other[n] ? { valor_outras_despesas: reais(other[n]!) } : {}),
      icms_origem: Number(s.icms_origin),
      icms_situacao_tributaria: s.icms_csosn,
      pis_situacao_tributaria: s.pis_cst,
      cofins_situacao_tributaria: s.cofins_cst,
    })),
    formas_pagamento: [{
      indicador_pagamento: o.received ? 0 : 1,
      forma_pagamento: s.payment_code,
      ...(s.payment_code === '99' ? { descricao_pagamento: 'Pagamento combinado com o cliente' } : {}),
      valor_pagamento: reais(total),
    }],
  };
}

const errorText = (b: Obj) => {
  const parts = [b.mensagem_sefaz, b.mensagem, ...(Array.isArray(b.erros) ? b.erros.map((e: Obj) => [e.campo, e.mensagem].filter(Boolean).join(': ')) : [])]
    .filter((x) => typeof x === 'string' && x.trim());
  return [...new Set(parts)].join(' · ').slice(0, 900) || null;
};

/** Corpo da consulta (ou da emissão síncrona) → resultado para nfe_apply. */
export function parseFocusNfe(b: Obj): NfeResult {
  const st = String(b.status ?? '');
  if (st === 'autorizado') {
    const key = onlyDigits(b.chave_nfe).slice(-44);
    const number = Number(b.numero);
    if (key.length !== 44 || !number) return { status: 'processing', message: 'autorizada; aguardando a chave da nota' };
    return { status: 'authorized', message: str(b.mensagem_sefaz), accessKey: key, number, series: Number(b.serie) || 1,
      danfePath: typeof b.caminho_danfe === 'string' ? b.caminho_danfe : null, xmlPath: typeof b.caminho_xml_nota_fiscal === 'string' ? b.caminho_xml_nota_fiscal : null };
  }
  if (st === 'processando_autorizacao') return { status: 'processing' };
  if (st === 'cancelado') return { status: 'canceled', message: str(b.mensagem_sefaz) };
  if (st === 'erro_autorizacao' || st === 'denegado') return { status: 'error', message: errorText(b) ?? 'nota rejeitada pela SEFAZ' };
  return { status: 'processing', message: st ? `situação na Focus: ${st}` : null };
}

const AUTH_ERROR = 'A Focus recusou o token: confira se é o token do ambiente escolhido (homologação ou produção) e cole de novo.';

async function call(f: typeof fetch, env: FocusEnv, token: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: Obj }> {
  const res = await f(`${FOCUS_HOST[env]}/v2${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  let json: Obj = {};
  try { const j = await res.json(); if (j && typeof j === 'object') json = j; } catch { /* corpo HTML (401) ou vazio */ }
  return { status: res.status, body: json };
}

/** Um item de trabalho → resultado (sem tocar no banco; testável). */
export async function runFocusWork(w: NfeWork, token: string, f: typeof fetch = fetch, now = new Date()): Promise<{ result: NfeResult; authError?: boolean }> {
  const ref = encodeURIComponent(w.ref);
  try {
    if (w.kind === 'send') {
      const r = await call(f, w.environment, token, 'POST', `/nfe?ref=${ref}`, buildNfePayload(w.data, now));
      if (r.status === 201 || r.status === 200) return { result: parseFocusNfe(r.body) };
      if (r.status === 202) return { result: { status: 'processing' } };
      if (r.status === 401) return { result: { status: 'error', message: AUTH_ERROR }, authError: true };
      if (r.status === 422 && ['already_processed', 'pending_operation'].includes(String(r.body.codigo))) return { result: { status: 'processing' } };
      if (r.status === 400 || r.status === 415 || r.status === 422) return { result: { status: 'error', message: errorText(r.body) ?? `a Focus recusou a nota (${r.status})` } };
      return { result: { status: 'retry', message: r.status === 429 ? 'limite de chamadas da Focus; nova tentativa em 1 minuto' : `a Focus respondeu ${r.status}; nova tentativa em 1 minuto` } };
    }
    if (w.kind === 'check') {
      const r = await call(f, w.environment, token, 'GET', `/nfe/${ref}`);
      if (r.status === 200) return { result: parseFocusNfe(r.body) };
      if (r.status === 404) return { result: { status: 'retry', message: 'a Focus não recebeu a nota; reenviando' } };
      if (r.status === 401) return { result: { status: 'processing', message: AUTH_ERROR }, authError: true };
      return { result: { status: 'processing', message: `consulta à Focus respondeu ${r.status}` } };
    }
    const r = await call(f, w.environment, token, 'DELETE', `/nfe/${ref}`, { justificativa: String(w.data.reason ?? '') });
    if (r.status === 200 && r.body.status === 'cancelado') return { result: { status: 'canceled', message: str(r.body.mensagem_sefaz) } };
    if (r.status === 200 || r.status === 400 || r.status === 404 || r.status === 422) return { result: { status: 'cancel_error', message: errorText(r.body) ?? `cancelamento recusado (${r.status})` } };
    if (r.status === 401) return { result: { status: 'cancel_error', message: AUTH_ERROR }, authError: true };
    return { result: { status: 'cancel_retry', message: `a Focus respondeu ${r.status}; nova tentativa em 1 minuto` } };
  } catch (e) {
    const message = `sem resposta da Focus (${(e as Error).name === 'TimeoutError' ? 'tempo esgotado' : 'rede'}); nova tentativa em 1 minuto`;
    return { result: w.kind === 'cancel' ? { status: 'cancel_retry', message } : w.kind === 'send' ? { status: 'retry', message } : { status: 'processing', message } };
  }
}

/** Rotina: envia notas pedidas, consulta as em processamento e cancela as pedidas. */
export async function processNfe(run: ServiceRun, f: typeof fetch = fetch, limit = 20): Promise<{ done: number; failed: number }> {
  const work = await run((tx) => nfeClaimWork(tx, limit));
  const tokens = new Map<string, { token: string; environment: FocusEnv } | null>();
  let done = 0; let failed = 0;
  for (const w of work) {
    try {
      if (!tokens.has(w.orgId)) tokens.set(w.orgId, await run((tx) => focusCredentials(tx, w.orgId)));
      const cred = tokens.get(w.orgId);
      // sem token (desconectada) ou token de outro ambiente: devolve para a fila sem chamar a Focus
      if (!cred || cred.environment !== w.environment) {
        await run((tx) => nfeApply(tx, w.id, w.kind === 'cancel' ? { status: 'cancel_retry', message: 'Focus desconectada ou em outro ambiente' }
          : w.kind === 'send' ? { status: 'retry', message: 'Focus desconectada ou em outro ambiente' } : { status: 'processing', message: 'Focus desconectada ou em outro ambiente' }));
        continue;
      }
      const { result, authError } = await runFocusWork(w, cred.token, f);
      await run((tx) => nfeApply(tx, w.id, result));
      await run((tx) => focusMark(tx, w.orgId, authError ? AUTH_ERROR : null));
      done++;
    } catch (e) { failed++; console.error('[focus]', (e as Error).message); }
  }
  return { done, failed };
}

/** Baixa o DANFE (PDF) ou o XML da nota na Focus, com o token do ambiente da nota. */
export async function fetchFocusFile(env: FocusEnv, token: string, path: string, f: typeof fetch = fetch): Promise<Response> {
  if (!/^\/arquivos\/[A-Za-z0-9/._-]+$/.test(path) || path.includes('..')) throw new Error('caminho inválido');
  return f(`${FOCUS_HOST[env]}${path}`, { headers: { authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}` }, signal: AbortSignal.timeout(25_000) });
}
