'use server';
import { importFreightReport, saveCostSetting } from '@nutra/domain';
import { act, fields, toState, type ActionState } from '@/lib/actions';
import { asCurrentUser } from '@/lib/session';
import { unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';

const PATHS = ['/relatorios', '/financeiro/dre', '/trafego'];

export async function saveCostAction(_: ActionState, f: FormData) {
  return act((tx, c) => saveCostSetting(tx, c.org.organizationId, fields(f)), 'Valor salvo.', PATHS);
}

export async function importFreightAction(_: ActionState, f: FormData): Promise<ActionState> {
  try {
    const file = f.get('file');
    if (file instanceof File && file.size > 2_000_000) return { ok: false, message: 'Arquivo muito grande.' };
    const text = file instanceof File && file.size > 0 ? await file.text() : String(f.get('text') ?? '');
    const r = await asCurrentUser((tx, c) => importFreightReport(tx, c.org.organizationId, text));
    for (const p of PATHS) revalidatePath(p);
    const un = r.unknown.length ? ` ${r.unknown.length} não encontrado(s) no Nutra: ${r.unknown.slice(0, 5).join(', ')}${r.unknown.length > 5 ? '…' : ''}.` : '';
    return { ok: r.saved + r.same > 0, message: `${r.saved} pedido(s) atualizado(s)${r.same ? `, ${r.same} já estava(m) certo(s)` : ''}.${un}` };
  } catch (e) { unstable_rethrow(e); return toState(e); }
}
