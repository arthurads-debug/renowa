import { WA_ALERTS, WA_ALERT_LANG } from '@nutra/shared';
import { alertChecked, alertConns, alertDone, alertDrafts, alertEnqueue, alertRulesDue, alertTake, type AlertConn } from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import type { Tx } from '@nutra/database';

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type AsUser = <T>(userId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface AlertOpts { org?: string; fetch?: typeof fetch; send?: boolean }
const cfgOf = (c: AlertConn): whatsapp.WaConfig => ({ token: c.token, version: whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null) });
const say = (e: unknown) => (e instanceof whatsapp.WaApiError ? e.message : 'Não foi possível falar com o WhatsApp agora.');
const NAMES = new Set(WA_ALERTS.map((a) => a.template));
const ready = (c: AlertConn, t: string) => c.templates[t] === 'APPROVED';

/** Lê na Meta a situação do número e dos textos. */
export async function checkConn(run: Run, c: AlertConn, f?: typeof fetch): Promise<AlertConn> {
  try {
    const p = await whatsapp.waPhoneInfo(cfgOf(c), c.phoneId, f);
    const list = (await whatsapp.waListTemplates(cfgOf(c), c.wabaId, f)).filter((t) => NAMES.has(t.name) && t.language === WA_ALERT_LANG);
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
  for (const a of WA_ALERTS.filter((x) => !c!.templates[x.template])) {
    try { c.templates[a.template] = await whatsapp.waCreateTemplate(cfgOf(c), c.wabaId, { name: a.template, language: WA_ALERT_LANG, text: a.text, sample: a.sample }, f); sent++; } catch (e) {
      console.error('[avisos] modelo', e instanceof whatsapp.WaApiError ? e.detail : (e as Error).name); error = `A Meta não aceitou o texto "${a.title}". Tente de novo mais tarde.`;
    }
  }
  if (sent) await run((tx) => alertChecked(tx, org, { phone: null, name: null, templates: c!.templates, error: null }));
  return { sent, error };
}

/** Rotina de cada minuto: monta o que está na hora (com as permissões de quem recebe) e envia o que está na fila. */
export async function runAlerts(run: Run, as: AsUser, o: AlertOpts = {}): Promise<{ queued: number; sent: number; failed: number }> {
  const out = { queued: 0, sent: 0, failed: 0 };
  const conns = new Map<string, AlertConn>();
  for (const c of await run((tx) => alertConns(tx, o.org ?? null))) {
    // enquanto falta aprovação, confere a cada 30 min; depois, uma vez por dia
    const wait = WA_ALERTS.every((a) => ready(c, a.template)) && c.phoneStatus === 'CONNECTED' ? 86_400_000 : 1_800_000;
    conns.set(c.org, !c.checkedAt || Date.now() - c.checkedAt.getTime() > wait ? await checkConn(run, c, o.fetch) : c);
  }
  for (const r of conns.size ? await run((tx) => alertRulesDue(tx)) : []) {
    const c = conns.get(r.org); const def = WA_ALERTS.find((a) => a.kind === r.kind);
    if (!c || !def || !ready(c, def.template)) continue;
    try {
      const drafts = await as(r.userId, (tx) => alertDrafts(tx, r.org, r.userId, r));
      if (drafts === null) await run((tx) => alertEnqueue(tx, r.org, r.userId, r.kind, { dedupe: r.day, params: [], refs: [] }, true));
      for (const d of drafts ?? []) if ((await run((tx) => alertEnqueue(tx, r.org, r.userId, r.kind, d))) !== null) out.queued++;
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
