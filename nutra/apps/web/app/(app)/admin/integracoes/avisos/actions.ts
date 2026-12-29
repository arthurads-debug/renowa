'use server';
import { randomInt } from 'node:crypto';
import { alertConns, alertDone, alertEnqueue, alertTake, platformWhatsappStatus, platformMetaSecret, waAlertConnect, waAlertDisconnect, waAlertRuleRemove, waAlertRuleSave, waAlertScreen } from '@nutra/domain';
import { whatsapp } from '@nutra/integrations';
import { WA_ALERT_LANG, waAlert } from '@nutra/shared';
import { act, fields, type ActionState } from '@/lib/actions';
import { checkConn, submitTemplates } from '@/lib/avisos-core';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { serviceRun } from '@/lib/whatsapp';

const PATHS = ['/admin/integracoes/avisos', '/admin/integracoes'];
const say = (e: unknown, other: string) => (e instanceof whatsapp.WaApiError ? e.message : other);

/** Chave do usuário do sistema: testada na hora, guardada no Vault, nunca volta para a tela. */
export async function connectAlertsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requirePermission('integrations.manage'); const org = ctx.org.organizationId;
  if (ctx.org.isDemo) return { ok: false, message: 'A organização de demonstração não envia mensagens reais.' };
  const token = String(f.get('token') ?? '').trim(); const waba = String(f.get('waba') ?? '').trim();
  if (!/^[A-Za-z0-9_\-|.]{40,4000}$/.test(token)) return { ok: false, message: 'Isso não parece a chave. Copie de novo na Meta, sem espaços.' };
  if (waba && !/^\d{5,30}$/.test(waba)) return { ok: false, message: 'A identificação da conta tem só números.' };
  try {
    const cfg: whatsapp.WaConfig = { token, version: whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null) };
    const app = await asCurrentUser((tx) => platformWhatsappStatus(tx)).catch(() => null); const secret = await serviceRun((tx) => platformMetaSecret(tx)).catch(() => null);
    const ids = waba ? [waba] : await whatsapp.waDiscoverWabas({ ...cfg, appId: app?.appId, appSecret: secret }).catch(() => [] as string[]);
    if (!ids.length) return { ok: false, message: 'A chave funciona, mas não achei a conta. Preencha também a identificação da conta de mensagens.' };
    const numbers = (await Promise.all(ids.map((w) => whatsapp.waListNumbers(cfg, w)))).flat().filter((n) => !/test number/i.test(n.name ?? ''));
    if (!numbers.length) return { ok: false, message: 'Essa chave não vê nenhum número de verdade (só o de teste). Na Meta, dê a ela acesso à conta Renowa Nutra.' };
    if (numbers.length > 1) return { ok: false, message: `Essa chave vê ${numbers.length} números. Preencha a identificação da conta de mensagens certa.` };
    const n = numbers[0]!; const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const info = await whatsapp.waPhoneInfo(cfg, n.id);
    // número recém-criado precisa ser ativado uma vez; enquanto a Meta analisa o nome isso pode falhar, e a tela mostra a situação
    const registered = info.status === 'CONNECTED' ? false : await whatsapp.waRegister(cfg, n.id, pin).then(() => true, (e) => { console.error('[avisos] registro', e instanceof whatsapp.WaApiError ? e.detail : (e as Error).name); return false; });
    await asCurrentUser((tx) => waAlertConnect(tx, org, { token, pin: registered ? pin : null, wabaId: n.wabaId, phoneId: n.id, display: n.display, name: n.name }));
    await whatsapp.waSubscribeApp(cfg, n.wabaId).catch((e) => console.error('[avisos] webhook', e instanceof whatsapp.WaApiError ? e.detail : (e as Error).name));
    const c = (await serviceRun((tx) => alertConns(tx, org)))[0]; if (c) await checkConn(serviceRun, c);
  } catch (e) { return { ok: false, message: say(e, 'Não foi possível conectar agora. Tente de novo.') }; }
  return act(async () => undefined, 'Conectado. Agora mande os textos para a Meta aprovar.', PATHS);
}
export async function disconnectAlertsAction(): Promise<ActionState> {
  return act((tx, c) => waAlertDisconnect(tx, c.org.organizationId), 'Desconectado. Nenhum aviso sai mais. Remova também a chave na Meta.', PATHS);
}
export async function submitTemplatesAction(): Promise<ActionState> {
  const org = (await requirePermission('integrations.manage')).org.organizationId;
  const r = await submitTemplates(serviceRun, org);
  const done = await act(async () => undefined, r.sent ? `${r.sent} texto(s) enviado(s) para análise da Meta.` : 'Situação atualizada: todos os textos já estão na Meta.', PATHS);
  return r.error ? { ok: false, message: r.error } : done;
}
export async function saveRuleAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => waAlertRuleSave(tx, c.org.organizationId, fields(f)), 'Salvo.', PATHS);
}
export async function removeRuleAction(_: ActionState, f: FormData): Promise<ActionState> {
  return act((tx, c) => waAlertRuleRemove(tx, c.org.organizationId, String(f.get('id') ?? '')), 'Removido.', PATHS);
}
/** Envia o texto com os dados de exemplo, só para a pessoa escolhida, para conferir se chega. */
export async function testRuleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const org = (await requirePermission('integrations.manage')).org.organizationId;
  const rule = (await asCurrentUser((tx) => waAlertScreen(tx, org))).rules.find((r) => r.id === String(f.get('id') ?? ''));
  const def = rule && waAlert(rule.kind); const c = (await serviceRun((tx) => alertConns(tx, org)))[0];
  if (!rule || !def || !c) return { ok: false, message: 'Conecte o WhatsApp de avisos antes.' };
  if (c.templates[def.template] !== 'APPROVED') return { ok: false, message: 'A Meta ainda não aprovou esse texto.' };
  const id = await serviceRun((tx) => alertEnqueue(tx, org, rule.userId, rule.kind, { dedupe: `teste-${Date.now()}`, params: def.sample, refs: [] }));
  const m = id === null ? undefined : (await serviceRun((tx) => alertTake(tx, org, 1, id)))[0];
  if (!m) return { ok: false, message: 'O teste entrou na fila e sai no próximo minuto.' };
  try {
    const ext = await whatsapp.waSendTemplate({ token: c.token, version: whatsapp.WA_VERSION(process.env.WHATSAPP_API_VERSION || null) }, c.phoneId, m.phone, m.template, WA_ALERT_LANG, m.params);
    await serviceRun((tx) => alertDone(tx, m.id, ext, null));
  } catch (e) { const msg = say(e, 'Falha ao enviar.'); await serviceRun((tx) => alertDone(tx, m.id, null, msg)); return { ok: false, message: msg }; }
  return act(async () => undefined, `Teste enviado para ${rule.name.split(' ')[0]}, com dados de exemplo.`, PATHS);
}
