import { nodeDef, isFlowNodeType } from '@nutra/validation';

export const SESSION_STATUS: Record<string, { t: string; c: string }> = {
  active: { t: 'Rodando', c: 'bg-lime-200 text-forest-900' }, waiting_reply: { t: 'Esperando resposta', c: 'bg-lime-100 text-forest-800' },
  waiting_event: { t: 'Esperando evento', c: 'bg-lime-100 text-forest-800' }, waiting_time: { t: 'Em espera', c: 'bg-forest-50 text-forest-700' },
  paused: { t: 'Pausada', c: 'bg-amber-50 text-amber-800' }, completed: { t: 'Concluída', c: 'bg-leaf-50 text-leaf-800' },
  transferred: { t: 'Com a equipe', c: 'bg-forest-900 text-white' }, cancelled: { t: 'Cancelada', c: 'bg-forest-50 text-forest-500' }, failed: { t: 'Falhou', c: 'bg-red-50 text-red-700' },
};
export const FLOW_STATUS: Record<string, { t: string; c: string }> = {
  draft: { t: 'Rascunho', c: 'bg-forest-50 text-forest-600' }, active: { t: 'Ativo', c: 'bg-leaf-50 text-leaf-800' },
  paused: { t: 'Pausado', c: 'bg-amber-50 text-amber-800' }, archived: { t: 'Arquivado', c: 'bg-forest-50 text-forest-400' },
};
export const nodeTypeLabel = (t: string) => (isFlowNodeType(t) ? nodeDef(t).label : t);
export const STEP_STATUS: Record<string, string> = { ok: 'ok', error: 'erro', retry: 'nova tentativa', waiting: 'esperando', skipped: 'pulado', info: 'aviso' };
export const seconds = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
export const usd = (micros: number) => `US$ ${(micros / 1_000_000).toFixed(micros < 10_000_000 ? 4 : 2)}`;
