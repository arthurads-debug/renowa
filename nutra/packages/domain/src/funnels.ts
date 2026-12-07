import type { Tx } from '@nutra/database';
import {
  FUNNEL_MEDIA_MAX, FUNNEL_MEDIA_TYPES, funnelFlow, funnelIdInput, funnelInput, funnelStartInput, funnelToggleInput, type FunnelFlow,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';

export type FunnelTrigger = 'new_conversation' | 'ad' | 'keyword' | 'manual';
export type FunnelRunStatus = 'running' | 'waiting_reply' | 'waiting_time' | 'done' | 'handed_off' | 'stopped' | 'failed';
export interface Funnel {
  id: string; name: string; trigger: FunnelTrigger; keywords: string[]; campaignIds: string[]; adIds: string[]; flow: FunnelFlow; enabled: boolean;
  updatedAt: Date; stats: { entered: number; active: number; handedOff: number; done: number; failed: number };
}
export interface FunnelMedia { id: string; kind: 'image' | 'audio' | 'video' | 'document'; mime: string; fileName: string; sizeBytes: number; voice: boolean; createdAt: Date }
export interface FunnelRunRow {
  id: string; funnelId: string; funnelName: string; conversationId: string; contact: string; status: FunnelRunStatus; node: string | null;
  source: FunnelTrigger; detail: string | null; startedAt: Date; updatedAt: Date;
}

const emptyFlow = (): FunnelFlow => ({ start: null, nodes: [] });
const flowOf = (v: unknown): FunnelFlow => { const p = funnelFlow.safeParse(v); return p.success ? p.data : emptyFlow(); };
const mapF = (r: Record<string, unknown>): Funnel => ({
  id: r.id as string, name: r.name as string, trigger: r.trigger as FunnelTrigger, keywords: (r.keywords as string[]) ?? [],
  campaignIds: (r.campaign_ids as string[]) ?? [], adIds: (r.ad_ids as string[]) ?? [], flow: flowOf(r.flow), enabled: r.enabled === true,
  updatedAt: r.updated_at as Date,
  stats: { entered: Number(r.entered ?? 0), active: Number(r.active ?? 0), handedOff: Number(r.handed_off ?? 0), done: Number(r.done ?? 0), failed: Number(r.failed ?? 0) },
});
const STATS = `
  (select count(*) from public.funnel_runs r where r.funnel_id = f.id and r.started_at > now() - interval '30 days') as entered,
  (select count(*) from public.funnel_runs r where r.funnel_id = f.id and r.status in ('running', 'waiting_reply', 'waiting_time')) as active,
  (select count(*) from public.funnel_runs r where r.funnel_id = f.id and r.status = 'handed_off' and r.started_at > now() - interval '30 days') as handed_off,
  (select count(*) from public.funnel_runs r where r.funnel_id = f.id and r.status = 'done' and r.started_at > now() - interval '30 days') as done,
  (select count(*) from public.funnel_runs r where r.funnel_id = f.id and r.status = 'failed' and r.started_at > now() - interval '30 days') as failed`;

export async function listFunnels(tx: Tx, org: string): Promise<Funnel[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`select f.*, ${STATS} from public.funnels f where f.organization_id = $1 order by f.created_at`, [org]);
  return rows.map(mapF);
}

export async function getFunnel(tx: Tx, org: string, id: string): Promise<Funnel | null> {
  await requirePermission(tx, org, 'automations.read');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await tx.query(`select f.*, ${STATS} from public.funnels f where f.organization_id = $1 and f.id = $2`, [org, id]);
  return rows[0] ? mapF(rows[0]) : null;
}

export async function saveFunnel(tx: Tx, org: string, raw: unknown): Promise<string> {
  const f = funnelInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  const media = f.flow.nodes.flatMap((n) => (n.type === 'media' ? [n.mediaId] : []));
  if (media.length) {
    const { rows } = await tx.query('select id from public.funnel_media where organization_id = $1 and id = any($2::uuid[])', [org, media]);
    if (rows.length !== new Set(media).size) throw new DomainError('invalid', 'Um dos arquivos do funil não existe mais: escolha outro.');
  }
  const { rows } = await guard(tx.query<{ id: string }>('select public.funnel_save($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [org, f.funnelId ?? null, f.name, f.trigger, f.trigger === 'keyword' ? f.keywords : [], f.trigger === 'ad' ? f.campaignIds : [],
     f.trigger === 'ad' ? f.adIds : [], JSON.stringify(f.flow)]));
  return rows[0]!.id;
}

export async function setFunnelEnabled(tx: Tx, org: string, raw: unknown): Promise<void> {
  const v = funnelToggleInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  if (v.enabled) {
    const { rows } = await tx.query('select flow from public.funnels where organization_id = $1 and id = $2', [org, v.funnelId]);
    if (rows[0] && !flowOf(rows[0].flow).start) throw new DomainError('invalid', 'Monte pelo menos um passo antes de ligar o funil.');
  }
  await guard(tx.query('select public.funnel_set_enabled($1,$2,$3)', [org, v.funnelId, v.enabled]));
}

export async function deleteFunnel(tx: Tx, org: string, raw: unknown): Promise<void> {
  const v = funnelIdInput.parse(raw);
  await requirePermission(tx, org, 'automations.manage');
  await guard(tx.query('select public.funnel_delete($1,$2)', [org, v.funnelId]));
}

export async function listFunnelMedia(tx: Tx, org: string): Promise<FunnelMedia[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query('select id, kind, mime, file_name, size_bytes, voice, created_at from public.funnel_media where organization_id = $1 order by created_at desc', [org]);
  return rows.map((r) => ({ id: r.id, kind: r.kind, mime: r.mime, fileName: r.file_name, sizeBytes: Number(r.size_bytes), voice: r.voice === true, createdAt: r.created_at }));
}

/** Normaliza o tipo (o WhatsApp só aceita estes) e decide se o áudio vai como "mensagem de voz" (.ogg OPUS). */
export function funnelMediaType(mime: string, fileName: string): { kind: FunnelMedia['kind']; mime: string; voice: boolean } | null {
  let m = mime.toLowerCase().split(';')[0]!.trim();
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (!m || m === 'application/octet-stream') m = ({ ogg: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', pdf: 'application/pdf' } as Record<string, string>)[ext] ?? m;
  if (m === 'audio/opus') m = 'audio/ogg';
  if (m === 'audio/x-m4a') m = 'audio/mp4';
  const kind = FUNNEL_MEDIA_TYPES[m];
  if (!kind) return null;
  return { kind, mime: m, voice: m === 'audio/ogg' };
}

export async function addFunnelMedia(tx: Tx, org: string, file: { name: string; mime: string; data: Uint8Array }): Promise<string> {
  await requirePermission(tx, org, 'automations.manage');
  const t = funnelMediaType(file.mime, file.name);
  if (!t) throw new DomainError('invalid', 'Formato não aceito pelo WhatsApp. Use JPG/PNG, MP3/OGG/M4A, MP4 ou PDF.');
  if (file.data.byteLength === 0) throw new DomainError('invalid', 'Arquivo vazio.');
  if (file.data.byteLength > FUNNEL_MEDIA_MAX) throw new DomainError('invalid', 'Arquivo maior que 4 MB. Diminua o tamanho (comprima o vídeo ou a imagem) e envie de novo.');
  if (t.kind === 'image' && file.data.byteLength > 5 * 1024 * 1024) throw new DomainError('invalid', 'Imagem acima de 5 MB.');
  const name = (file.name || 'arquivo').replace(/[\r\n]/g, ' ').trim().slice(0, 200) || 'arquivo';
  const { rows } = await guard(tx.query<{ id: string }>('select public.funnel_media_add($1,$2,$3,$4,$5,$6) as id', [org, t.kind, t.mime, name, t.voice, Buffer.from(file.data)]));
  return rows[0]!.id;
}

export async function deleteFunnelMedia(tx: Tx, org: string, id: string): Promise<void> {
  await requirePermission(tx, org, 'automations.manage');
  await guard(tx.query('select public.funnel_media_delete($1,$2)', [org, id]));
}

const mapRun = (r: Record<string, unknown>): FunnelRunRow => ({
  id: r.id as string, funnelId: r.funnel_id as string, funnelName: r.funnel_name as string, conversationId: r.conversation_id as string,
  contact: (r.contact_name as string | null) ?? `+${r.contact_wa_id as string}`, status: r.status as FunnelRunStatus, node: r.node as string | null,
  source: r.source as FunnelTrigger, detail: r.detail as string | null, startedAt: r.started_at as Date, updatedAt: r.updated_at as Date,
});

export async function listFunnelRuns(tx: Tx, org: string, opts: { funnelId?: string; limit?: number } = {}): Promise<FunnelRunRow[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`
    select r.*, f.name as funnel_name, c.contact_name, c.contact_wa_id from public.funnel_runs r
      join public.funnels f on f.id = r.funnel_id join public.conversations c on c.id = r.conversation_id
     where r.organization_id = $1 and ($2::uuid is null or r.funnel_id = $2) order by r.updated_at desc limit $3`,
  [org, opts.funnelId ?? null, Math.min(opts.limit ?? 30, 200)]);
  return rows.map(mapRun);
}

/** Funil em andamento numa conversa (para a tela do atendimento). */
export async function conversationFunnelRun(tx: Tx, org: string, conversationId: string): Promise<FunnelRunRow | null> {
  const { rows } = await tx.query(`
    select r.*, f.name as funnel_name, c.contact_name, c.contact_wa_id from public.funnel_runs r
      join public.funnels f on f.id = r.funnel_id join public.conversations c on c.id = r.conversation_id
     where r.organization_id = $1 and r.conversation_id = $2 order by r.started_at desc limit 1`, [org, conversationId]);
  return rows[0] ? mapRun(rows[0]) : null;
}

/** Funis ligados (para a atendente escolher na conversa). */
export async function enabledFunnels(tx: Tx, org: string): Promise<{ id: string; name: string }[]> {
  const { rows } = await tx.query('select id, name from public.funnels where organization_id = $1 and enabled order by name', [org]);
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

export async function startFunnelManual(tx: Tx, org: string, raw: unknown): Promise<string> {
  const v = funnelStartInput.parse(raw);
  await requirePermission(tx, org, 'conversations.reply');
  const { rows } = await guard(tx.query<{ id: string }>('select public.funnel_start_manual($1,$2,$3) as id', [org, v.funnelId, v.conversationId]));
  return rows[0]!.id;
}

/** Para o funil da conversa (equipe assumiu). true = havia um funil em andamento. */
export async function stopConversationFunnel(tx: Tx, org: string, conversationId: string, reason: string): Promise<boolean> {
  const { rows } = await guard(tx.query<{ ok: boolean }>('select public.funnel_stop_conversation($1,$2,$3) as ok', [org, conversationId, reason]));
  return rows[0]?.ok === true;
}

// ---------------------------------------------------------------------
// Motor (somente transação de serviço)
// ---------------------------------------------------------------------
export interface ClaimedRun {
  runId: string; org: string; funnelId: string; funnelName: string; flow: FunnelFlow; conversationId: string; node: string | null; status: FunnelRunStatus;
  attempts: number; replyId: string | null; replyText: string | null; hasReply: boolean; wakeAt: Date | null; waId: string; contactName: string | null;
  lastInboundAt: Date | null; lastInboundWamid: string | null; phoneNumberId: string | null;
}

export async function funnelOnInbound(tx: Tx, org: string, conversationId: string, messageId: number, isNew: boolean): Promise<string> {
  const { rows } = await tx.query<{ r: string }>('select public.funnel_on_inbound($1,$2,$3,$4) as r', [org, conversationId, messageId, isNew]);
  return rows[0]?.r ?? '';
}

export async function recordReplyId(tx: Tx, org: string, externalId: string, replyId: string): Promise<void> {
  await tx.query('select public.conversation_message_reply($1,$2,$3)', [org, externalId, replyId]);
}

export async function funnelClaim(tx: Tx, limit = 20): Promise<ClaimedRun[]> {
  const { rows } = await tx.query('select * from public.funnel_claim($1)', [limit]);
  return rows.map((r) => ({
    runId: r.run_id, org: r.organization_id, funnelId: r.funnel_id, funnelName: r.funnel_name, flow: flowOf(r.flow), conversationId: r.conversation_id,
    node: r.node, status: r.status, attempts: Number(r.attempts ?? 0), replyId: r.reply_id, replyText: r.reply_text, hasReply: r.has_reply === true,
    wakeAt: r.wake_at, waId: r.wa_id, contactName: r.contact_name, lastInboundAt: r.last_inbound_at, lastInboundWamid: r.last_inbound_wamid, phoneNumberId: r.phone_number_id,
  }));
}

export async function funnelRunUpdate(tx: Tx, runId: string, s: { node: string | null; status: FunnelRunStatus; wakeAt: Date | null; attempts: number; clearReply: boolean; detail: string | null }): Promise<void> {
  await tx.query('select public.funnel_run_update($1,$2,$3,$4,$5,$6,$7)', [runId, s.node, s.status, s.wakeAt, s.attempts, s.clearReply, s.detail]);
}

export async function funnelStepLog(tx: Tx, runId: string, node: string, kind: string, status: 'done' | 'skipped' | 'failed', detail: string | null): Promise<void> {
  await tx.query('select public.funnel_step_log($1,$2,$3,$4,$5)', [runId, node, kind, status, detail]);
}

export async function funnelRunActive(tx: Tx, runId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>('select public.funnel_run_active($1) as ok', [runId]);
  return rows[0]?.ok === true;
}

export async function funnelSendBegin(tx: Tx, org: string, conversationId: string, kind: string, body: string): Promise<number> {
  const { rows } = await tx.query<{ id: string }>('select public.funnel_send_begin($1,$2,$3,$4) as id', [org, conversationId, kind, body]);
  return Number(rows[0]!.id);
}

export async function funnelHandoff(tx: Tx, runId: string, note: string): Promise<void> {
  await tx.query('select public.funnel_handoff($1,$2)', [runId, note]);
}

export async function funnelMediaForSend(tx: Tx, mediaId: string, phoneNumberId: string): Promise<{ kind: FunnelMedia['kind']; mime: string; fileName: string; voice: boolean; waMediaId: string | null; data: Uint8Array | null } | null> {
  const { rows } = await tx.query('select * from public.funnel_media_for_send($1,$2)', [mediaId, phoneNumberId]);
  const r = rows[0];
  return r ? { kind: r.kind, mime: r.mime, fileName: r.file_name, voice: r.voice === true, waMediaId: r.wa_media_id, data: r.data ? new Uint8Array(r.data as Buffer) : null } : null;
}

export async function funnelMediaCache(tx: Tx, mediaId: string, phoneNumberId: string, waMediaId: string): Promise<void> {
  await tx.query('select public.funnel_media_cache($1,$2,$3)', [mediaId, phoneNumberId, waMediaId]);
}

/** Criativos importados das contas de anúncio (para escolher o funil por anúncio). */
export async function funnelAdChoices(tx: Tx, org: string): Promise<{ adId: string; name: string; campaign: string }[]> {
  await requirePermission(tx, org, 'automations.read');
  const { rows } = await tx.query(`
    select a.external_id, a.name, pc.name as campaign from public.ad_platform_ads a
      join public.ad_platform_campaigns pc on pc.id = a.platform_campaign_id
     where a.organization_id = $1 order by pc.name, a.name limit 300`, [org]);
  return rows.map((r) => ({ adId: r.external_id, name: r.name ?? r.external_id, campaign: r.campaign ?? '' }));
}
