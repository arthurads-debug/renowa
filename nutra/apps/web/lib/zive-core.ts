import { zivechatz } from '@nutra/integrations';
import { ziveClaim, ziveFailed, ziveIngest, zivePending, ziveProgress, ziveSeen, ziveTokensSave, type ZiveJob } from '@nutra/domain';
import type { Tx } from '@nutra/database';

type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface ZiveOpts { org?: string; base?: string; fetch?: zivechatz.ZiveFetch; /** chamadas por rodada (o limite deles é 60 por minuto) */ calls?: number; ms?: number }
const OVERLAP = 2 * 60_000;

/**
 * Traz as conversas da conexão escolhida. A cada rodada: 1) o que mudou desde a última (lista vem do mais recente para o mais antigo);
 * 2) um pedaço do histórico, até a data escolhida; 3) as mensagens dos atendimentos que mudaram. O que não couber fica para a próxima.
 */
export async function syncZive(run: Run, o: ZiveOpts = {}): Promise<{ orgs: number; tickets: number; messages: number; errors: number }> {
  const out = { orgs: 0, tickets: 0, messages: 0, errors: 0 };
  for (const job of await run((tx) => ziveClaim(tx, o.org ?? null))) {
    out.orgs++;
    try { const r = await one(run, job, o); out.tickets += r.tickets; out.messages += r.messages; } catch (e) {
      out.errors++;
      const z = e instanceof zivechatz.ZiveError ? e : null;
      console.error('[zivechatz]', z ? z.detail || z.message : (e as Error).message); // nunca o conteúdo das conversas
      await run((tx) => ziveProgress(tx, job.org, { error: z?.message ?? 'Erro ao guardar as conversas. O Nutra tenta de novo sozinho.', login: z?.login }));
    }
  }
  return out;
}

async function one(run: Run, job: ZiveJob, o: ZiveOpts): Promise<{ tickets: number; messages: number }> {
  let t = JSON.parse(job.tokens) as zivechatz.ZiveTokens;
  if (t.expiresAt < Date.now() + 5 * 60_000) {
    t = await zivechatz.refreshTokens(job.clientId, t, o.base, o.fetch);
    await run((tx) => ziveTokensSave(tx, job.org, t)); // na hora: a renovação antiga deixa de valer
  }
  const end = Date.now() + (o.ms ?? 40_000); const max = o.calls ?? 45;
  const c = await new zivechatz.ZiveClient(t.access, o.base, o.fetch).start();
  const room = (keep = 0) => c.calls < max - keep && Date.now() < end;
  const since = job.since.getTime();
  const page = async (n: number) => {
    const r = await c.tickets(n);
    const mine = r.items.filter((x) => x.connectionId === job.connectionId && !x.isGroup && /^\d{8,20}$/.test(x.number) && Date.parse(x.updatedAt) >= since);
    if (mine.length) await run((tx) => ziveSeen(tx, job.org, mine.map((x) => ({ id: x.id, number: x.number, name: x.name, at: x.updatedAt }))));
    const at = r.items.map((x) => Date.parse(x.updatedAt));
    return { more: r.more && r.items.length > 0, newest: Math.max(0, ...at), oldest: Math.min(Infinity, ...at) };
  };
  // 1) novidades
  const from = job.cursorAt ? job.cursorAt.getTime() - OVERLAP : null;
  let p = await page(1); const cursor = p.newest ? new Date(p.newest).toISOString() : null;
  let n = 1;
  while (from !== null && p.more && p.oldest > from && room(10)) p = await page(++n);
  const gap = from !== null && p.more && p.oldest > from; // ficou muito tempo parado: refaz o histórico
  // 2) histórico
  let next = gap ? 1 : job.page; let done: boolean | undefined = gap ? false : undefined;
  if (!job.historyDone && !gap) for (let i = 0; i < 12 && done === undefined && room(15); i++) { const h = await page(next); if (!h.more || h.oldest < since || next >= 500) done = true; else next++; }
  // 3) mensagens
  let tickets = 0, messages = 0, bad = 0;
  for (const x of await run((tx) => zivePending(tx, job.org, max))) {
    if (!room() || bad >= 3) break;
    try {
      const list = await c.messages(x.id);
      messages += await run((tx) => ziveIngest(tx, job.org, x.id, x.seen, list)); tickets++;
    } catch (e) {
      if (!(e instanceof zivechatz.ZiveError) || e.login) throw e;
      bad++; await run((tx) => ziveFailed(tx, job.org, x.id));
    }
  }
  if (bad >= 3) throw new zivechatz.ZiveError('A ZiveChatz falhou ao mostrar algumas conversas. O Nutra tenta de novo sozinho.', false, '3 conversas seguidas');
  await run((tx) => ziveProgress(tx, job.org, { cursor, page: job.historyDone && !gap ? null : next, done }));
  return { tickets, messages };
}
