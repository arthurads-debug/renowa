'use server';
import { aiMarkTested, aiSetEnabled, integrationFailed } from '@nutra/domain';
import { act, type ActionState } from '@/lib/actions';
import { aiErrorMessage, aiReady, aiTest } from '@/lib/ai';
import { asCurrentUser, requirePermission } from '@/lib/session';

export async function aiTestAction(): Promise<ActionState> {
  const ctx = await requirePermission('ai.manage');
  if (!aiReady()) return { ok: false, message: 'Falta a ANTHROPIC_API_KEY no servidor (veja o passo a passo).' };
  let model: string;
  try { model = await aiTest(); }
  catch (e) {
    const msg = aiErrorMessage(e);
    console.error('[ai test]', (e as Error).message);
    await asCurrentUser((tx) => integrationFailed(tx, ctx.org.organizationId, 'ai', msg)).catch(() => undefined);
    return { ok: false, message: msg };
  }
  return act((tx, c) => aiMarkTested(tx, c.org.organizationId, model), 'Conexão testada: a IA está ativa nos atendimentos.', ['/admin/ia', '/admin/integracoes']);
}

export async function aiDisableAction(): Promise<ActionState> {
  return act((tx, c) => aiSetEnabled(tx, c.org.organizationId, false), 'IA desligada nesta organização.', ['/admin/ia', '/admin/integracoes']);
}
