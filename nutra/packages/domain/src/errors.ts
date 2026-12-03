export class DomainError extends Error {
  constructor(public readonly code: 'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'unauthenticated', message: string) { super(message); }
}
export const forbidden = (m = 'Você não tem permissão para esta ação.') => new DomainError('forbidden', m);

/** Converte erros do Postgres em erros de domínio com mensagem segura. */
export function mapPgError(e: unknown): never {
  const err = e as { code?: string; message?: string; constraint?: string };
  if (err instanceof DomainError) throw err;
  switch (err.code) {
    case '42501': throw new DomainError('forbidden', err.message && !/row-level security|permission denied/.test(err.message) ? err.message : 'Você não tem permissão para esta ação.');
    case '23505': throw new DomainError('conflict', err.message && !/duplicate key/.test(err.message) ? err.message : 'Já existe um registro com esses dados.');
    case 'P0002': throw new DomainError('not_found', err.message ?? 'Não encontrado.');
    case '28000': throw new DomainError('unauthenticated', 'Sessão inválida.');
    case '23514': throw new DomainError('invalid', err.message && !/violates check constraint/.test(err.message) ? err.message : 'Dados inválidos.');
    case '23503': throw new DomainError('invalid', 'Registro relacionado não encontrado ou em uso.');
    case '22P02': throw new DomainError('invalid', 'Dados inválidos.');
    default: throw e;
  }
}

export const guard = async <T>(p: Promise<T>): Promise<T> => { try { return await p; } catch (e) { return mapPgError(e); } };
