import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { aiStatus, claudiaCanAct } from '@nutra/domain';
import { ROLES } from '@nutra/shared';
import { aiEnv } from './env';
import { aiErrorMessage } from './ai';
import { asCurrentUser, type AppContext } from './session';
import type { ClaudiaDeps } from './claudia-core';

/** Modelo da Nina: Claude Haiku 5.5 (o mais barato da Anthropic), trocável por NUTRA_CLAUDIA_MODEL. */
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

/**
 * Resumo do dia da Nina: a IA escreve 2 a 4 frases a partir dos números que a pessoa pode ver (ninaBriefFacts).
 * Uma chamada por pessoa e dia (guardado em assistant_daily_briefs). Falhou = sem resumo hoje, os avisos por regra continuam.
 */
export async function writeDailyBrief(who: string, facts: Record<string, unknown>): Promise<string | null> {
  const e = aiEnv();
  if (!e) return null;
  const client = new Anthropic({ apiKey: e.apiKey, maxRetries: 1, timeout: 30_000 });
  const res = await client.messages.create({
    // resumo curto e direto: sem raciocínio (no Haiku 5.5 ele vem ligado e pode gastar todo o limite antes do texto)
    model: claudiaModel(), max_tokens: 1200, thinking: { type: 'disabled' },
    system: 'Você é a Nina, assistente da equipe de vendas no Nutra. Escreva o resumo do dia para a pessoa em português do Brasil: '
      + '2 a 4 frases curtas, texto simples (sem listas, títulos ou marcações), começando pelo que mais importa, com os números exatos dos dados. '
      + 'Termine com uma ação concreta para hoje. Use só os dados recebidos; não invente nada. Sem saudação longa: no máximo "Bom dia/Boa tarde/Boa noite, <nome>." conforme o campo agora',
    messages: [{ role: 'user', content: `Pessoa: ${who}\nDados de agora (JSON):\n${JSON.stringify(facts)}` }],
  });
  const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw new Error(`resumo vazio (stop_reason ${res.stop_reason}, blocos ${res.content.map((b) => b.type).join(',') || 'nenhum'})`);
  return text;
}
