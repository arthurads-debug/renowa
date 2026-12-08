import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { aiStatus, claudiaCanAct } from '@nutra/domain';
import { ROLES } from '@nutra/shared';
import { aiEnv } from './env';
import { aiErrorMessage } from './ai';
import { asCurrentUser, type AppContext } from './session';
import type { ClaudiaDeps } from './claudia-core';

/** Modelo da Cláudia: Claude Haiku 5.5 (o mais barato da Anthropic), trocável por NUTRA_CLAUDIA_MODEL. */
export const claudiaModel = () => process.env.NUTRA_CLAUDIA_MODEL || 'claude-haiku-5-5';

export type ClaudiaAvailability = 'ready' | 'no_key' | 'disabled';

export async function claudiaAvailability(ctx: AppContext): Promise<ClaudiaAvailability> {
  if (!aiEnv()) return 'no_key';
  const st = await asCurrentUser((tx) => aiStatus(tx, ctx.org.organizationId)).catch(() => null);
  return st?.status === 'disabled' ? 'disabled' : 'ready';
}

export async function claudiaDeps(ctx: AppContext): Promise<ClaudiaDeps> {
  const e = aiEnv();
  if (!e) throw new Error('ANTHROPIC_API_KEY ausente');
  const client = new Anthropic({ apiKey: e.apiKey, maxRetries: 2, timeout: 50_000 });
  const name = await asCurrentUser(async (tx) => (await tx.query<{ n: string | null }>(
    `select coalesce(nullif(trim(full_name), ''), email) as n from public.profiles where id = auth.uid()`)).rows[0]?.n ?? null).catch(() => null);
  return {
    create: (p) => client.messages.create(p),
    run: (fn) => asCurrentUser((tx) => fn(tx)),
    org: ctx.org.organizationId,
    model: claudiaModel(),
    who: { name: name ?? ctx.user.email, role: ROLES[ctx.org.role].name, orgName: ctx.org.organizationName },
    apiError: aiErrorMessage,
    canAct: claudiaCanAct(ctx.org.role),
  };
}
