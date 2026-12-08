import { headers } from 'next/headers';
import { aiStatus } from '@nutra/domain';
import { formatDateTime } from '@nutra/shared';
import { asCurrentUser, requirePermission } from '@/lib/session';
import { publicOrigin } from '@/lib/env';
import { aiReady } from '@/lib/ai';
import { aiKeyProblem } from '@/lib/env';
import { guides } from '@/lib/setup';
import { PageHeader } from '@/components/ui/page-header';
import { ActionForm } from '@/components/ui/action-form';
import { SetupGuide } from '@/components/ui/setup-guide';
import { Tone } from '@/components/ui/status-badge';
import { aiDisableAction, aiTestAction } from './actions';

export const metadata = { title: 'IA' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const ctx = await requirePermission('ai.manage');
  const st = await asCurrentUser((tx) => aiStatus(tx, ctx.org.organizationId));
  const g = guides(publicOrigin(await headers())).ai;
  const ready = aiReady();
  const keyProblem = aiKeyProblem();
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administração" title="IA"
        description="Resumo de atendimentos e sugestão de respostas com o Claude, da Anthropic. A IA só lê a conversa quando alguém clica no botão, e o resultado fica como nota interna (o cliente não vê)." />

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-forest-900">Situação nesta organização</h2>
            <p className="text-sm text-forest-500">
              {st.status === 'connected' ? <>Ativa{st.model ? <> · modelo <code className="font-mono text-xs">{st.model}</code></> : null}{st.lastTestedAt && <> · testada em {formatDateTime(st.lastTestedAt)}</>}</>
                : st.status === 'disabled' ? 'Desligada por um administrador.'
                : st.status === 'error' ? 'O último teste falhou.' : ready ? 'Chave configurada no servidor. Falta testar.' : 'Falta configurar a chave no servidor.'}
            </p>
            {st.lastError && <p className="text-sm text-red-600">{st.lastError}</p>}
            {keyProblem && <p className="text-sm text-red-600">A chave cadastrada na Vercel (ANTHROPIC_API_KEY) {keyProblem}.</p>}
          </div>
          {st.status === 'connected' ? <Tone tone="ok">Ativa</Tone> : <Tone tone={ready ? 'info' : 'warn'}>{ready ? 'Pronta para testar' : 'Falta configurar'}</Tone>}
        </div>
        {ctx.org.isDemo ? <p className="text-sm text-forest-500">A organização de demonstração não usa a IA (as conversas são fictícias).</p> : (
          <div className="flex flex-wrap gap-2">
            <ActionForm action={aiTestAction} submit={st.status === 'connected' ? 'Testar de novo' : 'Testar conexão'} submitClass={ready ? 'btn' : 'btn opacity-50'} />
            {st.status === 'connected' && <ActionForm action={aiDisableAction} submit="Desligar a IA" submitClass="btn-secondary" confirm="Desligar a IA nesta organização?" />}
          </div>
        )}
        <ul className="list-disc space-y-1 pl-5 text-sm text-forest-600">
          <li><b>Resumir com IA</b>: em cada atendimento, cria uma nota interna com o que o cliente quer, o que já foi confirmado e o próximo passo.</li>
          <li><b>Sugerir resposta com IA</b>: cria uma nota com uma sugestão de mensagem; o atendente revisa e envia.</li>
          <li>Quem pode usar: perfis com a permissão &quot;Usar IA&quot; (Administração › Permissões).</li>
        </ul>
      </section>

      <SetupGuide guide={g} open={!ready} connected={st.status === 'connected'} />
    </div>
  );
}
