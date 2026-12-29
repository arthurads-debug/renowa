import Link from 'next/link';
import { Icon } from '@/components/ui/icons';
import { requirePermission } from '@/lib/session';
import { integrationHub } from '@/lib/integration-hub';
import { PageHeader } from '@/components/ui/page-header';
import { IntegrationCard } from '@/components/ui/integration-card';

export const metadata = { title: 'Integrações' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('integrations.read');
  const { items } = await integrationHub(ctx);
  const connected = items.filter((i) => i.state === 'connected' || i.state === 'automatic').length;
  const todo = items.filter((i) => i.state === 'ready' || i.state === 'pending' || i.state === 'error');
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Integrações" title="Conecte suas ferramentas"
        description="Tudo o que o Nutra conversa com outros sistemas fica aqui. Clique em um cartão para conectar ou ver o passo a passo." />

      <section className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="card !p-3 sm:!p-4"><p className="text-xs text-forest-500 max-[359px]:text-[11px] sm:text-sm">Funcionando</p><p className="mt-1 text-2xl font-bold text-forest-900">{connected} <span className="text-base font-medium text-forest-300">de {items.length}</span></p></div>
        <div className="card !p-3 sm:!p-4"><p className="text-xs text-forest-500 sm:text-sm">Prontas</p><p className="mt-1 text-2xl font-bold text-sky-700">{items.filter((i) => i.state === 'ready').length}</p></div>
        <div className="card !p-3 sm:!p-4"><p className="text-xs text-forest-500 sm:text-sm">Pendentes</p><p className={`mt-1 text-2xl font-bold ${todo.some((i) => i.state !== 'ready') ? 'text-amber-600' : 'text-forest-900'}`}>{items.filter((i) => i.state === 'pending' || i.state === 'error').length}</p></div>
      </section>

      {ctx.permissions.has('integrations.manage') && (
        <Link href="/admin/integracoes/avisos" className="card flex items-center gap-3.5">
          <span className="fn-tile is-leaf"><Icon name="bell" className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1"><b className="fn-h block">Avisos no WhatsApp</b><span className="block text-sm text-forest-500">Escolha quem recebe o resumo do dia, as cobranças e os alertas no WhatsApp.</span></span>
          <Icon name="next" />
        </Link>)}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((i) => <IntegrationCard key={i.key} item={i} />)}
      </section>

      <p className="text-xs text-forest-400">Uma integração só aparece como Conectada depois de um teste real feito pelo servidor. Senhas e chaves nunca aparecem nesta tela.</p>
    </div>
  );
}
