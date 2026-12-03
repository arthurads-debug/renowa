import 'server-only';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import type { Tx } from '@nutra/database';
import { DomainError } from '@nutra/domain';
import { ZodError } from 'zod';
import { asCurrentUser, type AppContext } from './session';

export type ActionState = { ok: boolean; message: string; id?: string } | null;

/** Converte erros em mensagens seguras para o usuário (sem vazar detalhes internos). */
export function toState(e: unknown, okMessage = 'Salvo.'): ActionState {
  if (e === undefined) return { ok: true, message: okMessage };
  if (e instanceof DomainError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues.map((i) => `${i.path.join('.') || 'campo'}: ${i.message}`).join('; ') };
  console.error('[action]', e);
  return { ok: false, message: 'Erro inesperado. Tente novamente.' };
}

/** Executa uma ação de domínio como o usuário logado, revalida as telas e devolve a mensagem. */
export async function act<T>(fn: (tx: Tx, ctx: AppContext) => Promise<T>, ok: string, paths: string[] = []): Promise<ActionState> {
  let out: T;
  try { out = await asCurrentUser(fn); } catch (e) { unstable_rethrow(e); return toState(e); }
  for (const p of paths) revalidatePath(p);
  return { ...toState(undefined, ok)!, ...(typeof out === 'string' ? { id: out } : {}) };
}

/** FormData → objeto simples (campos repetidos viram lista). */
export function fields(f: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of f.entries()) {
    if (typeof v !== 'string') continue;
    if (k in o) o[k] = ([] as unknown[]).concat(o[k], v); else o[k] = v;
  }
  return o;
}

/** Lê um campo JSON (listas montadas no navegador, ex.: itens do pedido). */
export function jsonField(f: FormData, k: string): unknown {
  try { return JSON.parse(String(f.get(k) ?? '[]')); } catch { return []; }
}
