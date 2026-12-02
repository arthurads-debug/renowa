import 'server-only';
import { DomainError } from '@nutra/domain';
import { ZodError } from 'zod';

export type ActionState = { ok: boolean; message: string } | null;

/** Converte erros em mensagens seguras para o usuário (sem vazar detalhes internos). */
export function toState(e: unknown, okMessage = 'Salvo.'): ActionState {
  if (e === undefined) return { ok: true, message: okMessage };
  if (e instanceof DomainError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues.map((i) => `${i.path.join('.') || 'campo'}: ${i.message}`).join('; ') };
  console.error('[action]', e);
  return { ok: false, message: 'Erro inesperado. Tente novamente.' };
}
