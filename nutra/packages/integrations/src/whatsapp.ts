/**
 * WhatsApp Cloud API — recepção de webhooks (documentação oficial lida em 2026-12-03, ver INTEGRATIONS.md).
 * - Verificação: GET com hub.mode=subscribe, hub.verify_token, hub.challenge → 200 com o challenge.
 * - Assinatura: X-Hub-Signature-256: sha256=<hex HMAC-SHA256(app secret, corpo bruto)>.
 * - Corpo: object=whatsapp_business_account, entry[].changes[] com field=messages e value.{metadata, contacts, messages, statuses}.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyChallenge(params: URLSearchParams, verifyToken: string): string | null {
  const mode = params.get('hub.mode'); const token = params.get('hub.verify_token'); const challenge = params.get('hub.challenge');
  if (mode !== 'subscribe' || !token || !challenge || !verifyToken) return null;
  const a = Buffer.from(token); const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}

export function verifySignature(rawBody: string | Buffer, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false;
  const got = header.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
}

/** Anúncio Click-to-WhatsApp (messages[].referral): source_id é o ID do anúncio; ctwa_clid falta em posicionamentos de Status. */
export interface WaReferral { sourceId: string | null; sourceType: string | null; sourceUrl: string | null; headline: string | null; ctwaClid: string | null }
export interface WaInbound { phoneNumberId: string; waId: string; name: string | null; externalId: string; kind: string; body: string | null; at: Date | null; referral: WaReferral | null; replyId?: string | null }
export interface WaStatus { phoneNumberId: string; externalId: string; status: string; error: string | null }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Texto legível de cada tipo; mídia fica registrada pelo tipo e legenda (download da mídia exige o token). */
function bodyOf(m: Obj, type: string): string | null {
  const t = obj(m[type]);
  switch (type) {
    case 'text': return str(t.body);
    case 'image': case 'video': case 'document': return str(t.caption) ?? str(t.filename);
    case 'button': return str(t.text);
    case 'reaction': return str(t.emoji);
    case 'location': return [str(t.name), str(t.address)].filter(Boolean).join(' · ') || 'Localização';
    case 'interactive': return str(obj(t.button_reply).title) ?? str(obj(t.list_reply).title);
    default: return null;
  }
}

/** id do botão/linha tocado (mensagens interativas que o próprio Nutra mandou). */
function replyIdOf(m: Obj, type: string): string | null {
  if (type !== 'interactive') return null;
  const t = obj(m.interactive);
  return (str(obj(t.button_reply).id) ?? str(obj(t.list_reply).id))?.slice(0, 256) ?? null;
}

function referralOf(r: unknown): WaReferral | null {
  if (!r || typeof r !== 'object') return null;
  const o = obj(r);
  const sourceId = str(o.source_id);
  const ref: WaReferral = {
    sourceId: sourceId && /^[A-Za-z0-9_.:-]{1,80}$/.test(sourceId) ? sourceId : null, sourceType: str(o.source_type)?.slice(0, 20) ?? null,
    sourceUrl: str(o.source_url)?.slice(0, 500) ?? null, headline: str(o.headline)?.slice(0, 300) ?? null, ctwaClid: str(o.ctwa_clid)?.slice(0, 300) ?? null,
  };
  return ref.sourceId || ref.ctwaClid ? ref : null;
}

export function parseWebhook(payload: unknown): { inbound: WaInbound[]; statuses: WaStatus[] } {
  const inbound: WaInbound[] = []; const statuses: WaStatus[] = [];
  const p = obj(payload);
  if (p.object !== 'whatsapp_business_account') return { inbound, statuses };
  for (const entry of arr(p.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const ch = obj(change);
      if (ch.field !== 'messages') continue;
      const v = obj(ch.value);
      const phoneNumberId = str(obj(v.metadata).phone_number_id);
      if (!phoneNumberId) continue;
      const names = new Map<string, string>();
      for (const c of arr(v.contacts)) { const co = obj(c); const id = str(co.wa_id); const nm = str(obj(co.profile).name); if (id && nm) names.set(id, nm); }
      for (const m of arr(v.messages)) {
        const mo = obj(m); const from = str(mo.from); const id = str(mo.id); const type = str(mo.type) ?? 'other';
        if (!from || !/^[0-9]{8,20}$/.test(from) || !id) continue;   // sem telefone (só BSUID) ainda não é suportado
        const ts = Number(str(mo.timestamp));
        inbound.push({ phoneNumberId, waId: from, name: names.get(from) ?? null, externalId: id, kind: type, body: bodyOf(mo, type)?.slice(0, 4096) ?? null,
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null, referral: referralOf(mo.referral), replyId: replyIdOf(mo, type) });
      }
      for (const s of arr(v.statuses)) {
        const so = obj(s); const id = str(so.id); const status = str(so.status);
        if (!id || !status) continue;
        const err = obj(arr(so.errors)[0]);
        statuses.push({ phoneNumberId, externalId: id, status, error: str(err.title) ?? str(err.message) });
      }
    }
  }
  return { inbound, statuses };
}

// =====================================================================
// Envio e conta (documentação oficial lida em 2026-12-04, ver INTEGRATIONS.md)
// - Texto: POST /{v}/{phone-number-id}/messages {messaging_product:'whatsapp', recipient_type:'individual', to, type:'text', text:{body, preview_url}}
//   → messages[].id (wamid). Fora da janela de 24 h desde a última mensagem do cliente, só modelos (templates) aprovados.
// - Modelo: type:'template', template:{name, language:{code}, components:[{type:'body', parameters:[{type:'text', text}]}]}
// - Números: GET /{v}/{waba-id}/phone_numbers (id, display_phone_number, verified_name, quality_rating)
// - Webhooks do app na conta: POST /{v}/{waba-id}/subscribed_apps → {success:true}
// - Contas que o token enxerga: GET /{v}/debug_token?input_token=… (granular_scopes[].target_ids de
//   whatsapp_business_management), com o token do app "{app-id}|{app-secret}".
// - Modelos: GET /{v}/{waba-id}/message_templates (name, language, status, components)
// =====================================================================
export const WA_VERSION = (v?: string | null) => (v && /^v\d{2}\.0$/.test(v) ? v : 'v27.0');
export interface WaConfig { token: string; version: string; appId?: string | null; appSecret?: string | null }
export interface WaNumber { id: string; display: string; name: string | null; quality: string | null; wabaId: string }
export interface WaTemplate { name: string; language: string; status: string; body: string; params: number }

export class WaApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: number, public readonly detail: string) { super(message); }
  /** Erro definitivo (não adianta tentar de novo agora). */
  get permanent(): boolean { return this.status >= 400 && this.status < 500 && ![4, 80007, 130429, 131048, 131056].includes(this.code); }
}

const G = (v: string) => `https://graph.facebook.com/${v}`;

async function waFetch(cfg: WaConfig, path: string, init: RequestInit = {}, f: typeof fetch = fetch): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await f(`${G(cfg.version)}/${path}`, { ...init, headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new WaApiError('Não foi possível falar com o WhatsApp agora. Tente de novo.', 0, 0, String((e as Error).message));
  }
  const t = await res.text();
  let body: Record<string, unknown>;
  try { body = JSON.parse(t) as Record<string, unknown>; } catch { body = { raw: t.slice(0, 300) }; }
  if (!res.ok) {
    const e = obj(body.error); const code = Number(e.code ?? 0);
    const msg = code === 190 ? 'O token do WhatsApp expirou ou foi revogado. Gere um novo token de usuário do sistema.'
      : code === 131047 || code === 470 ? 'Passaram mais de 24 h desde a última mensagem do cliente: só modelos aprovados podem ser enviados.'
      : code === 131026 ? 'Esse número não pode receber mensagens (não tem WhatsApp ou não aceitou os termos).'
      : code === 132001 ? 'O modelo não existe nesse idioma ou ainda não foi aprovado.'
      : code === 10 || code === 200 ? 'O token não tem permissão para essa conta do WhatsApp (whatsapp_business_messaging/management).'
      : [4, 80007, 130429, 131048, 131056].includes(code) ? 'O WhatsApp limitou os envios por agora. Tente de novo em alguns minutos.'
      : 'O WhatsApp recusou a mensagem.';
    throw new WaApiError(msg, res.status, code, `code ${code}: ${String(e.message ?? body.raw ?? '').slice(0, 300)}`);
  }
  return body;
}

export async function waSendText(cfg: WaConfig, phoneId: string, to: string, body: string, f?: typeof fetch): Promise<string> {
  const r = await waFetch(cfg, `${phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body } }) }, f);
  const id = str(obj(arr(r.messages)[0]).id);
  if (!id) throw new WaApiError('O WhatsApp não confirmou o envio.', 200, 0, JSON.stringify(r).slice(0, 300));
  return id;
}

export async function waSendTemplate(cfg: WaConfig, phoneId: string, to: string, name: string, lang: string, params: string[], f?: typeof fetch): Promise<string> {
  const template: Record<string, unknown> = { name, language: { code: lang } };
  if (params.length) template.components = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: text || '-' })) }];
  const r = await waFetch(cfg, `${phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template }) }, f);
  const id = str(obj(arr(r.messages)[0]).id);
  if (!id) throw new WaApiError('O WhatsApp não confirmou o envio.', 200, 0, JSON.stringify(r).slice(0, 300));
  return id;
}

/** IDs das contas do WhatsApp Business que o token enxerga (pelo debug_token). */
export async function waDiscoverWabas(cfg: WaConfig, f?: typeof fetch): Promise<string[]> {
  if (!cfg.appId || !cfg.appSecret) return [];
  const q = new URLSearchParams({ input_token: cfg.token });
  const r = await waFetch({ ...cfg, token: `${cfg.appId}|${cfg.appSecret}` }, `debug_token?${q}`, {}, f);
  const ids = new Set<string>();
  for (const g of arr(obj(r.data).granular_scopes)) {
    const go = obj(g);
    if (go.scope !== 'whatsapp_business_management' && go.scope !== 'whatsapp_business_messaging') continue;
    for (const t of arr(go.target_ids)) { const s = String(t); if (/^[0-9]{5,30}$/.test(s)) ids.add(s); }
  }
  return [...ids];
}

export async function waListNumbers(cfg: WaConfig, wabaId: string, f?: typeof fetch): Promise<WaNumber[]> {
  const r = await waFetch(cfg, `${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating`, {}, f);
  return arr(r.data).map((n) => obj(n)).filter((n) => str(n.id)).map((n) => ({
    id: String(n.id), display: str(n.display_phone_number) ?? String(n.id), name: str(n.verified_name), quality: str(n.quality_rating), wabaId,
  }));
}

export async function waSubscribeApp(cfg: WaConfig, wabaId: string, f?: typeof fetch): Promise<void> {
  const r = await waFetch(cfg, `${wabaId}/subscribed_apps`, { method: 'POST' }, f);
  if (r.success !== true) throw new WaApiError('O WhatsApp não confirmou a assinatura dos webhooks.', 200, 0, JSON.stringify(r).slice(0, 300));
}

export async function waListTemplates(cfg: WaConfig, wabaId: string, f?: typeof fetch): Promise<WaTemplate[]> {
  const r = await waFetch(cfg, `${wabaId}/message_templates?fields=name,language,status,components&limit=200`, {}, f);
  return arr(r.data).map((t) => obj(t)).filter((t) => str(t.name) && str(t.language)).map((t) => {
    const body = str(obj(arr(t.components).map(obj).find((c) => c.type === 'BODY')).text) ?? '';
    const params = new Set(body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size;
    return { name: String(t.name), language: String(t.language), status: String(t.status ?? ''), body, params };
  });
}

// =====================================================================
// Funis (documentação oficial lida em 2026-12-07, ver INTEGRATIONS.md)
// - Botões: type:'interactive', interactive:{type:'button', body:{text≤1024}, action:{buttons:[{type:'reply', reply:{id≤256, title≤20}}] (≤3)}}
// - Lista: interactive:{type:'list', body:{text≤4096}, action:{button≤20, sections:[{title≤24, rows:[{id≤200, title≤24}]}]}} (≤10 linhas)
// - Mídia: type:'image'|'video'|'document'|'audio', {id, caption≤1024 (não em áudio), filename (documento), voice:true (áudio .ogg OPUS)}
// - Upload: POST /{phone-number-id}/media multipart (messaging_product=whatsapp, type, file) → {id} (vale 30 dias)
// - Digitando: POST /{phone-number-id}/messages {messaging_product, status:'read', message_id:<recebida>, typing_indicator:{type:'text'}}
//   some ao responder ou em 25 s; também marca a mensagem como lida
// - Webhook: messages[].interactive.button_reply.id / list_reply.id
// =====================================================================
export interface WaChoice { id: string; title: string }

const sentId = (r: Record<string, unknown>) => {
  const id = str(obj(arr(r.messages)[0]).id);
  if (!id) throw new WaApiError('O WhatsApp não confirmou o envio.', 200, 0, JSON.stringify(r).slice(0, 300));
  return id;
};
const send = (cfg: WaConfig, phoneId: string, to: string, payload: Record<string, unknown>, f?: typeof fetch) =>
  waFetch(cfg, `${phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload }) }, f).then(sentId);

/** Pergunta com até 3 botões, ou lista (até 10 opções) quando há mais. */
export function interactivePayload(body: string, choices: WaChoice[], listButton = 'Ver opções'): Record<string, unknown> {
  if (choices.length <= 3) {
    return { type: 'interactive', interactive: { type: 'button', body: { text: body.slice(0, 1024) },
      action: { buttons: choices.map((c) => ({ type: 'reply', reply: { id: c.id.slice(0, 256), title: c.title.slice(0, 20) } })) } } };
  }
  return { type: 'interactive', interactive: { type: 'list', body: { text: body.slice(0, 4096) },
    action: { button: (listButton || 'Ver opções').slice(0, 20), sections: [{ title: 'Opções', rows: choices.slice(0, 10).map((c) => ({ id: c.id.slice(0, 200), title: c.title.slice(0, 24) })) }] } } };
}

/** Lista oficial (mesmo com 1 a 3 opções), com descrição por linha. */
export function listPayload(body: string, button: string, rows: { id: string; title: string; description?: string }[]): Record<string, unknown> {
  return { type: 'interactive', interactive: { type: 'list', body: { text: body.slice(0, 4096) },
    action: { button: (button || 'Ver opções').slice(0, 20), sections: [{ title: 'Opções', rows: rows.slice(0, 10).map((r) => ({ id: r.id.slice(0, 200), title: r.title.slice(0, 24),
      ...(r.description ? { description: r.description.slice(0, 72) } : {}) })) }] } } };
}
/** Envia uma carga já montada (botões, lista ou mídia) e devolve o id da mensagem. */
export const waSendPayload = (cfg: WaConfig, phoneId: string, to: string, payload: Record<string, unknown>, f?: typeof fetch) => send(cfg, phoneId, to, payload, f);

export const waSendInteractive = (cfg: WaConfig, phoneId: string, to: string, body: string, choices: WaChoice[], listButton?: string, f?: typeof fetch) =>
  send(cfg, phoneId, to, interactivePayload(body, choices, listButton), f);

export function mediaPayload(kind: 'image' | 'audio' | 'video' | 'document', mediaId: string, o: { caption?: string; fileName?: string; voice?: boolean } = {}): Record<string, unknown> {
  const m: Record<string, unknown> = { id: mediaId };
  if (kind === 'audio') { if (o.voice) m.voice = true; }
  else if (o.caption) m.caption = o.caption.slice(0, 1024);
  if (kind === 'document' && o.fileName) m.filename = o.fileName.slice(0, 200);
  return { type: kind, [kind]: m };
}

export const waSendMedia = (cfg: WaConfig, phoneId: string, to: string, kind: 'image' | 'audio' | 'video' | 'document', mediaId: string,
  o: { caption?: string; fileName?: string; voice?: boolean } = {}, f?: typeof fetch) => send(cfg, phoneId, to, mediaPayload(kind, mediaId, o), f);

/** Sobe o arquivo para o WhatsApp e devolve o id da mídia. */
export async function waUploadMedia(cfg: WaConfig, phoneId: string, data: Uint8Array, mime: string, fileName: string, f: typeof fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([new Uint8Array(data)], { type: mime }), fileName);
  let res: Response;
  try {
    res = await f(`${G(cfg.version)}/${phoneId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.token}` }, body: form, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new WaApiError('Não foi possível enviar o arquivo ao WhatsApp agora.', 0, 0, String((e as Error).message));
  }
  const t = await res.text();
  let body: Record<string, unknown>;
  try { body = JSON.parse(t) as Record<string, unknown>; } catch { body = { raw: t.slice(0, 300) }; }
  const id = str(body.id);
  if (!res.ok || !id) {
    const e = obj(body.error); const code = Number(e.code ?? 0);
    throw new WaApiError(code === 190 ? 'O token do WhatsApp expirou ou foi revogado.' : 'O WhatsApp recusou o arquivo (formato ou tamanho).', res.status, code,
      `code ${code}: ${String(e.message ?? body.raw ?? '').slice(0, 300)}`);
  }
  return id;
}

/** Mostra "digitando…" ao cliente (e marca a última mensagem dele como lida). */
export async function waTyping(cfg: WaConfig, phoneId: string, inboundMessageId: string, f?: typeof fetch): Promise<void> {
  await waFetch(cfg, `${phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: inboundMessageId, typing_indicator: { type: 'text' } }) }, f);
}

// =====================================================================
// Cadastro incorporado (Embedded Signup) — documentação oficial lida em 2026-12-08 (ver INTEGRATIONS.md)
// - Troca do código (vale 5 min): GET /{v}/oauth/access_token?client_id&client_secret&code → {access_token, token_type}
//   (token de negócio: business integration system user).
// - Registro do número (Cloud API): POST /{v}/{phone-number-id}/register {messaging_product:'whatsapp', pin:'6 dígitos'};
//   limite de 10 tentativas por número em 72 h (erro 133016).
// =====================================================================
export async function waExchangeCode(appId: string, appSecret: string, code: string, version: string, f: typeof fetch = fetch): Promise<string> {
  const q = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  let res: Response;
  try { res = await f(`${G(version)}/oauth/access_token?${q}`, { signal: AbortSignal.timeout(20_000) }); }
  catch (e) { throw new WaApiError('Não foi possível falar com a Meta agora. Tente de novo.', 0, 0, String((e as Error).message)); }
  let body: Record<string, unknown> = {};
  try { body = obj(await res.json()); } catch { /* corpo vazio */ }
  const token = str(body.access_token);
  if (!res.ok || !token) {
    const e = obj(body.error);
    throw new WaApiError('A Meta não aceitou a conexão (o código expira em 5 minutos). Clique em "Conectar WhatsApp" de novo.', res.status, Number(e.code ?? 0), `code ${String(e.code ?? '')}: ${String(e.message ?? '').slice(0, 300)}`);
  }
  return token;
}

export async function waRegister(cfg: WaConfig, phoneId: string, pin: string, f?: typeof fetch): Promise<void> {
  const r = await waFetch(cfg, `${phoneId}/register`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', pin }) }, f);
  if (r.success !== true) throw new WaApiError('O WhatsApp não confirmou o registro do número.', 200, 0, JSON.stringify(r).slice(0, 300));
}

// =====================================================================
// Coexistência (app WhatsApp Business no celular + Cloud API) — documentação oficial lida em 2026-12-08
// (embedded-signup/onboarding-business-app-users, ver INTEGRATIONS.md)
// - Cadastro: FB.login extras {setup:{}, featureType:'whatsapp_business_app_onboarding', sessionInfoVersion:'3'};
//   evento FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING com waba_id/phone_number_id. NÃO chamar /register.
// - Em até 24 h: POST /{phone-number-id}/smb_app_data {messaging_product:'whatsapp', sync_type:'smb_app_state_sync'|'history'}
//   (cada um só uma vez). Histórico de até 180 dias, sem grupos.
// - Webhook history: value.history[] {metadata{phase,chunk_order,progress}, threads[]{id, context{wa_id}, messages[]}} ou
//   errors[] com code 2593109 (a pessoa não quis compartilhar o histórico).
// - Webhook smb_message_echoes: value.message_echoes[] {from, to, id, timestamp, type, ...} (enviadas pelo app do celular).
// - Webhook smb_app_state_sync: value.state_sync[] {type:'contact', contact{full_name, first_name, phone_number}, action add|remove}.
// =====================================================================
export type SmbSyncType = 'smb_app_state_sync' | 'history';

export async function waSmbAppData(cfg: WaConfig, phoneId: string, syncType: SmbSyncType, f?: typeof fetch): Promise<void> {
  const r = await waFetch(cfg, `${phoneId}/smb_app_data`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: syncType }) }, f);
  if (r.success === false) throw new WaApiError('O WhatsApp não aceitou o pedido de sincronização.', 200, 0, JSON.stringify(r).slice(0, 300));
}

export interface WaEcho { phoneNumberId: string; waId: string; externalId: string; kind: string; body: string | null; at: Date | null }
export interface WaHistoryMessage { phoneNumberId: string; waId: string; name: string | null; externalId: string; direction: 'in' | 'out'; kind: string; body: string | null; at: Date; status: string | null }
export interface WaHistoryProgress { phoneNumberId: string; phase: number | null; progress: number | null; declined: boolean; error: string | null }
export interface WaContactSync { phoneNumberId: string; waId: string; name: string | null; remove: boolean }
export interface WaCoexistence { echoes: WaEcho[]; history: WaHistoryMessage[]; progress: WaHistoryProgress[]; contacts: WaContactSync[] }

const phoneOf = (v: unknown): string | null => { const d = (str(v) ?? '').replace(/\D/g, ''); return /^[0-9]{8,20}$/.test(d) ? d : null; };
const tsOf = (v: unknown): Date | null => { const n = Number(typeof v === 'number' ? v : str(v)); return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null; };

export function parseCoexistence(payload: unknown): WaCoexistence {
  const out: WaCoexistence = { echoes: [], history: [], progress: [], contacts: [] };
  const p = obj(payload);
  if (p.object !== 'whatsapp_business_account') return out;
  for (const entry of arr(p.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const ch = obj(change); const v = obj(ch.value);
      const md = obj(v.metadata);
      const phoneNumberId = str(md.phone_number_id);
      if (!phoneNumberId) continue;
      const own = phoneOf(md.display_phone_number);
      if (ch.field === 'smb_message_echoes') {
        for (const m of arr(v.message_echoes)) {
          const mo = obj(m); const to = phoneOf(mo.to); const id = str(mo.id); const type = str(mo.type) ?? 'other';
          if (!to || !id) continue;
          out.echoes.push({ phoneNumberId, waId: to, externalId: id, kind: type, body: bodyOf(mo, type)?.slice(0, 4096) ?? null, at: tsOf(mo.timestamp) });
        }
      } else if (ch.field === 'history') {
        for (const h of arr(v.history)) {
          const ho = obj(h);
          const err = obj(arr(ho.errors)[0]);
          if (Object.keys(err).length) {
            const code = Number(err.code ?? 0);
            out.progress.push({ phoneNumberId, phase: null, progress: null, declined: code === 2593109,
              error: `code ${code}: ${String(err.title ?? err.message ?? '').slice(0, 300)}` });
            continue;
          }
          const meta = obj(ho.metadata);
          const phase = Number(meta.phase); const progress = Number(meta.progress);
          out.progress.push({ phoneNumberId, phase: Number.isFinite(phase) ? phase : null, progress: Number.isFinite(progress) ? progress : null, declined: false, error: null });
          for (const t of arr(ho.threads)) {
            const to = obj(t);
            const waId = phoneOf(obj(to.context).wa_id) ?? phoneOf(to.id);
            if (!waId) continue;   // grupos e contatos sem telefone não entram
            for (const m of arr(to.messages)) {
              const mo = obj(m); const id = str(mo.id); const type = str(mo.type) ?? 'other'; const at = tsOf(mo.timestamp);
              if (!id || !at) continue;
              const from = phoneOf(mo.from);
              const direction: 'in' | 'out' = from === waId ? 'in' : from && own && from === own ? 'out' : from ? 'out' : 'in';
              out.history.push({ phoneNumberId, waId, name: null, externalId: id, direction, kind: type, body: bodyOf(mo, type)?.slice(0, 4096) ?? null, at,
                status: str(obj(mo.history_context).status) });
            }
          }
        }
      } else if (ch.field === 'smb_app_state_sync') {
        for (const s of arr(v.state_sync)) {
          const so = obj(s);
          if (so.type !== 'contact') continue;
          const c = obj(so.contact); const waId = phoneOf(c.phone_number);
          if (!waId) continue;
          out.contacts.push({ phoneNumberId, waId, name: (str(c.full_name) ?? str(c.first_name))?.slice(0, 160) ?? null, remove: so.action === 'remove' });
        }
      }
    }
  }
  return out;
}

// =====================================================================
// Avisos da equipe (número próprio da empresa)
// - Situação: GET /{phone-number-id}?fields=display_phone_number,verified_name,status,name_status
// - Criar modelo: POST /{waba-id}/message_templates {name, language, category:'UTILITY', components:[{type:'BODY', text, example:{body_text:[[…]]}}]}
// =====================================================================
export interface WaPhoneInfo { display: string | null; name: string | null; status: string | null; nameStatus: string | null }
export async function waPhoneInfo(cfg: WaConfig, phoneId: string, f?: typeof fetch): Promise<WaPhoneInfo> {
  const r = await waFetch(cfg, `${phoneId}?fields=display_phone_number,verified_name,status,name_status`, {}, f);
  return { display: str(r.display_phone_number), name: str(r.verified_name), status: str(r.status), nameStatus: str(r.name_status) };
}
export async function waCreateTemplate(cfg: WaConfig, wabaId: string, t: { name: string; language: string; text: string; sample: string[] }, f?: typeof fetch): Promise<string> {
  const r = await waFetch(cfg, `${wabaId}/message_templates`, { method: 'POST', body: JSON.stringify({ name: t.name, language: t.language, category: 'UTILITY',
    components: [{ type: 'BODY', text: t.text, example: { body_text: [t.sample] } }] }) }, f);
  return str(r.status) ?? 'PENDING';
}
