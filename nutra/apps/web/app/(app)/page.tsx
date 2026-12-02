import { MENU, ROLES } from '@nutra/shared';
import { appContext } from '@/lib/session';

export default async function Home() {
  const ctx = await appContext();
  const items = MENU.flatMap((s) => s.items.map((i) => ({ ...i, section: s.label })));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Início</h1>
        <p className="text-sm text-slate-600">{ctx.org.organizationName} · seu cargo: {ROLES[ctx.org.role].name}</p>
      </div>
      <div className="card">
        <h2 className="font-semibold">Estado dos módulos</h2>
        <p className="mb-3 text-sm text-slate-500">Somente a Fundação (Fase 1) está implementada. Os demais módulos aparecem desabilitados no menu até serem entregues.</p>
        <table className="table">
          <thead><tr><th>Área</th><th>Módulo</th><th>Fase</th><th>Situação</th><th>Seu acesso</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.key}>
                <td>{i.section}</td><td>{i.label}</td><td>{i.phase}</td>
                <td>{i.status === 'available' ? <span className="badge bg-brand-100 text-brand-800">Disponível</span> : <span className="badge bg-slate-100 text-slate-600">Planejado</span>}</td>
                <td>{ctx.permissions.has(i.permission) ? 'Sim' : 'Não'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
