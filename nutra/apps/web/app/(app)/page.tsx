import Link from 'next/link';
import { redirect } from 'next/navigation';
import { buildMenu, ROLES } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { IntegrationMark, StatePill } from '@/components/ui/integration-card';
import { integrationHub } from '@/lib/integration-hub';
import { appContext } from '@/lib/session';

export const metadata = { title: 'Início' };
export const dynamic = 'force-dynamic';

function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Belem' }).format(new Date()));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** Atalhos principais, na ordem em que a equipe mais usa (só os que o cargo pode abrir). */
const SHORTCUTS = [
  { key: 'pedidos', label: 'Pedidos', text: 'Criar, confirmar e acompanhar', icon: 'logistica' },
  { key: 'atendimentos', label: 'Atendimentos', text: 'Conversas do WhatsApp', icon: 'comercial' },
  { key: 'visao-geral', label: 'Visão geral', text: 'Vendas de hoje e do mês', icon: 'principal' },
  { key: 'trafego', label: 'Tráfego', text: 'Investimento x vendas (ROAS)', icon: 'marketing' },
  { key: 'fin-visao', label: 'Financeiro', text: 'A receber, recebido e a pagar', icon: 'financeiro' },
  { key: 'clientes', label: 'Clientes', text: 'Cadastro e histórico', icon: 'equipe' },
  { key: 'rastreamento', label: 'Rastreamento', text: 'Envios e entregas', icon: 'logistica' },
  { key: 'tarefas', label: 'Tarefas', text: 'O que falta fazer', icon: 'check' },
] as const;

export default async function Home() {
  const ctx = await appContext();
  // Conta só de TV (sem nenhuma outra tela) vai direto para o painel.
  if (ctx.permissions.size === 1 && ctx.permissions.has('realtime.tv')) redirect('/tv');
  const items = buildMenu(ctx.permissions).flatMap((s) => s.items).filter((i) => i.status === 'available');
  const byKey = new Map(items.map((i) => [i.key, i]));
  const shortcuts = SHORTCUTS.filter((s) => byKey.has(s.key)).map((s) => ({ ...s, href: byKey.get(s.key)!.href }));
  const hub = ctx.permissions.has('integrations.read') ? (await integrationHub(ctx)).items : [];
  const todo = hub.filter((i) => i.state === 'ready' || i.state === 'pending' || i.state === 'error');
  const working = hub.length - todo.length;

  return (
    <div className="space-y-8">
      <header>
        <p className="page-eyebrow">{greeting()}</p>
        <h1 className="page-title mt-1">{ctx.org.organizationName}</h1>
        <p className="mt-1.5 text-sm text-forest-500">Você entrou como <b className="font-semibold text-forest-700">{ROLES[ctx.org.role].name}</b>. Escolha por onde começar.</p>
      </header>

      {shortcuts.length > 0 && (
        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {shortcuts.map((s) => (
            <Link key={s.key} href={s.href} className="card group flex flex-col gap-3 !p-4 transition hover:border-forest-200 hover:shadow-md">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-forest-50 text-forest-700 transition group-hover:bg-leaf-600 group-hover:text-white"><Icon name={s.icon} /></span>
              <span>
                <span className="block font-semibold text-forest-900">{s.label}</span>
                <span className="mt-0.5 block text-xs text-forest-500">{s.text}</span>
              </span>
            </Link>
          ))}
        </section>
      )}

      {hub.length > 0 && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-forest-900">Integrações</h2>
              <p className="text-sm text-forest-500">{working} de {hub.length} funcionando{todo.length ? ` · ${todo.length} esperando você` : ' · tudo certo'}</p>
            </div>
            <Link href="/admin/integracoes" className="btn-secondary">Abrir integrações <Icon name="arrow" /></Link>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {hub.map((i) => (
              <li key={i.key}>
                <Link href={i.href} className="flex items-center gap-3 rounded-xl border border-forest-50 p-2.5 transition hover:border-forest-100 hover:bg-forest-50/50">
                  <IntegrationMark k={i.key} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-forest-800">{i.name}</span>
                  <StatePill state={i.state} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
