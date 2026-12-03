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
export interface WaInbound { phoneNumberId: string; waId: string; name: string | null; externalId: string; kind: string; body: string | null; at: Date | null; referral: WaReferral | null }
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
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null, referral: referralOf(mo.referral) });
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
