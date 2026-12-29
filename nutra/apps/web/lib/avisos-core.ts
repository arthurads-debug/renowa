import { WA_ALERT_LANG, waAlertItems, waCompile, waSamples, type WaAlertItem } from '@nutra/shared';
import { alertChecked, alertConns, alertDone, alertDrafts, alertEnqueue, alertRulesDue, alertTake, waAlertTexts, type AlertConn } from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import type { Tx } from '@nutra/database';

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type AsUser = <T>(userId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface AlertOpts { org?: string; fetch?: typeof fetch; send?: boolean }
const cfgOf = (c: AlertConn): whatsapp.WaConfig => ({ token: c.token, version: whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null) });
const say = (e: unknown) => (e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com o WhatsApp agora.');
const itemsOf = async (run: Run, c: AlertConn) => waAlertItems(await run((tx) => waAlertTexts(tx, c.org)), c.templates);
/** O texto que vale agora (o último aprovado) preenchido; null enquanto a Meta não aprovar nenhum. */
export function fillLive(i: WaAlertItem, values: Record<string, string>): { template: string; params: string[] } | null {
  return i.live && { template: i.live.template, params: waCompile(i.live.body).keys.map((k) => values[k] ?? '-') };
}

/** Lê na Meta a situação do número e dos textos. */
export async function checkConn(run: Run, c: AlertConn, f?: typeof fetch): Promise<AlertConn> {
  try {
    const p = await whatsapp.waPhoneInfo(cfgOf(c), c.phoneId, f);
    const list = (await whatsapp.waListTemplates(cfgOf(c), c.wabaId, f)).filter((t) => t.name.startsWith('nutra_') && t.language === WA_ALERT_LANG);
    const templates = Object.fromEntries(list.map((t) => [t.name, t.status]));
    await run((tx) => alertChecked(tx, c.org, { phone: p.status, name: p.nameStatus, templates, error: null }));
    return { ...c, phoneStatus: p.status, templates };
  } catch (e) {
    console.error('[avisos] consulta', e instanceof whatsapp.WaApiError ? e.detail : (e as Error).name);
    await run((tx) => alertChecked(tx, c.org, { phone: null, name: null, templates: null, error: say(e) }));
    return c;
  }
}
/** Manda para análise da Meta os textos que ainda não estão lá. */
export async function submitTemplates(run: Run, org: string, f?: typeof fetch): Promise<{ sent: number; error: string | null }> {
  let c = (await run((tx) => alertConns(tx, org)))[0]; if (!c) return { sent: 0, error: 'Conecte o WhatsApp de avisos antes.' };
  c = await checkConn(run, c, f); let sent = 0; let error: string | null = null;
  for (const a of (await itemsOf(run, c)).filter((x) => !x.latest.status)) {
    const t = waCompile(a.latest.body); const s = waSamples(a.fields);
    try { c.templates[a.latest.template] = await whatsapp.waCreateTemplate(cfgOf(c), c.wabaId, { name: a.latest.template, language: WA_ALERT_LANG, text: t.text, sample: t.keys.map((k) => s[k] ?? '-') }, f); sent++; } catch (e) {
      console.error('[avisos] modelo', e instanceof whatsapp.WaApiError ? e.detail : (e as Error).name); error = `A Meta não aceitou o texto "${a.title}". Tente de novo mais tarde.`;
    }
  }
  if (sent) await run((tx) => alertChecked(tx, org, { phone: null, name: null, templates: c!.templates, error: null }));
  return { sent, error };
}

/** Rotina de cada minuto: monta o que está na hora (com as permissões de quem recebe) e envia o que está na fila. */
export async function runAlerts(run: Run, as: AsUser, o: AlertOpts = {}): Promise<{ queued: number; sent: number; failed: number }> {
  const out = { queued: 0, sent: 0, failed: 0 };
  const conns = new Map<string, AlertConn>(); const items = new Map<string, WaAlertItem[]>();
  for (const c of await run((tx) => alertConns(tx, o.org ?? null))) {
    // enquanto falta aprovação, confere a cada 30 min; depois, uma vez por dia
    const wait = (await itemsOf(run, c)).every((a) => a.latest.status === 'APPROVED') && c.phoneStatus === 'CONNECTED' ? 86_400_000 : 1_800_000;
    conns.set(c.org, !c.checkedAt || Date.now() - c.checkedAt.getTime() > wait ? await checkConn(run, c, o.fetch) : c);
    items.set(c.org, await itemsOf(run, conns.get(c.org)!));
  }
  for (const r of conns.size ? await run((tx) => alertRulesDue(tx)) : []) {
    const item = items.get(r.org)?.find((a) => a.kind === r.kind); if (!item?.live) continue;
    try {
      const drafts = await as(r.userId, (tx) => alertDrafts(tx, r.org, r.userId, r));
      if (drafts === null) await run((tx) => alertEnqueue(tx, r.org, r.userId, r.kind, { dedupe: r.day, template: item.live!.template, params: [], refs: [] }, true));
      for (const d of drafts ?? []) if ((await run((tx) => alertEnqueue(tx, r.org, r.userId, r.kind, { ...d, ...fillLive(item, d.values)! }))) !== null) out.queued++;
    } catch (e) { console.error('[avisos] texto', r.kind, (e as Error).message); }
  }
  for (const c of conns.values()) for (const m of await run((tx) => alertTake(tx, c.org, 20))) {
    try {
      const id = await whatsapp.waSendTemplate(cfgOf(c), c.phoneId, m.phone, m.template, WA_ALERT_LANG, m.params, o.fetch);
      await run((tx) => alertDone(tx, m.id, id, null)); out.sent++;
    } catch (e) {
      const w = e instanceof whatsapp.WaApiError ? e : null; console.error('[avisos] envio', w ? w.detail : (e as Error).name);
      // sem resposta da Meta (status 0) não dá para saber se saiu: não repete, para não duplicar
      await run((tx) => alertDone(tx, m.id, null, say(e), !!w && w.status > 0 && !w.permanent)); out.failed++;
    }
  }
  return out;
}
