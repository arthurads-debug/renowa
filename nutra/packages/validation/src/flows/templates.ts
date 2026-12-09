import { defaultConfig, type FlowNodeType } from './registry';
import type { FlowEdge, FlowGraph, FlowNode } from './graph';
import { flowSettings, type FlowSettings } from './settings';

/**
 * Modelos prontos (página "Modelos"). Cada um é um fluxo comum, montado com os mesmos blocos do editor;
 * ao usar, vira um rascunho da organização para ajustar e publicar. Nada é publicado sozinho.
 */
export interface FlowTemplate { id: string; name: string; description: string; category: string; build: () => { graph: FlowGraph; settings: FlowSettings } }

function builder() {
  const nodes: FlowNode[] = []; const edges: FlowEdge[] = [];
  let y = 0;
  const add = (id: string, type: FlowNodeType, config: Record<string, unknown> = {}, x = 0, at?: number) => {
    nodes.push({ id, type, position: { x, y: at ?? y }, label: '', config: { ...defaultConfig(type), ...config } });
    y = (at ?? y) + 170;
    return id;
  };
  const link = (source: string, sourceHandle: string, target: string) => { edges.push({ id: `e-${source}-${sourceHandle}-${target}`.slice(0, 120), source, sourceHandle, target }); };
  return { add, link, graph: (): FlowGraph => ({ nodes, edges }) };
}

export const FLOW_TEMPLATES: readonly FlowTemplate[] = [
  {
    id: 'triagem', name: 'Triagem com menu', category: 'Atendimento',
    description: 'Saudação, menu com 3 opções (comprar, pedido, falar com alguém) e transferência para a equipe fora do expediente ou quando pedirem.',
    build: () => {
      const b = builder();
      b.add('gatilho', 'trigger.conversation_new');
      b.add('horario', 'logic.business_hours');
      b.add('menu', 'msg.menu', { text: '{{system.greeting}}, {{contact.first_name | tudo bem}}! Como posso ajudar?\n\n1. Quero comprar\n2. Meu pedido\n3. Falar com alguém',
        options: [{ id: 'comprar', label: 'Quero comprar' }, { id: 'pedido', label: 'Meu pedido' }, { id: 'humano', label: 'Falar com alguém' }], timeout: { amount: 30, unit: 'm' } });
      b.add('consulta', 'int.order_get', {}, -320);
      b.add('status', 'msg.text', { text: 'Seu pedido {{nodes.consulta.number}} está: {{nodes.consulta.logistics | em preparação}}. Rastreio: {{nodes.consulta.tracking_code | ainda sem código}}.' }, -320);
      b.add('fim', 'end.finish', {}, -320);
      b.add('fora', 'msg.text', { text: 'Estamos fora do horário agora 🌙 Sua mensagem ficou registrada e respondemos assim que voltarmos.' }, 380, 170);
      b.add('transferir', 'svc.transfer', { note: 'Veio da triagem automática.' }, 320, 680);
      b.link('gatilho', 'next', 'horario'); b.link('horario', 'open', 'menu'); b.link('horario', 'closed', 'fora');
      b.link('fora', 'next', 'transferir');
      b.link('menu', 'opt:comprar', 'transferir'); b.link('menu', 'opt:humano', 'transferir'); b.link('menu', 'opt:pedido', 'consulta');
      b.link('consulta', 'found', 'status'); b.link('consulta', 'not_found', 'transferir'); b.link('status', 'next', 'fim');
      return { graph: b.graph(), settings: flowSettings.parse({}) };
    },
  },
  {
    id: 'pos_entrega', name: 'Pós-entrega com pesquisa', category: 'Pós-venda',
    description: 'Quando o pedido é entregue, espera 1 dia, pergunta se chegou tudo certo e pede a nota de 1 a 5.',
    build: () => {
      const b = builder();
      b.add('gatilho', 'trigger.order_delivered');
      b.add('espera', 'logic.wait', { delay: { amount: 1, unit: 'd' } });
      b.add('modelo', 'msg.template', { name: '', lang: 'pt_BR' });
      b.add('pesquisa', 'end.csat');
      b.add('tarefa', 'int.task_create', { title: 'Cliente avaliou com nota baixa: {{contact.name}}', priority: 'high' }, 320);
      b.add('nota', 'logic.if', { condition: { left: 'vars.csat', op: 'lte', right: '3' } }, 0, 680);
      b.add('fim', 'end.finish', {}, -320, 850);
      b.link('gatilho', 'next', 'espera'); b.link('espera', 'next', 'modelo'); b.link('modelo', 'next', 'pesquisa');
      b.link('pesquisa', 'answered', 'nota'); b.link('nota', 'true', 'tarefa'); b.link('nota', 'false', 'fim'); b.link('tarefa', 'next', 'fim');
      return { graph: b.graph(), settings: flowSettings.parse({ inactivity: null }) };
    },
  },
  {
    id: 'pagamento', name: 'Pagamento confirmado', category: 'Financeiro',
    description: 'Avisa o cliente que o pagamento foi recebido, etiqueta como "pagou" e notifica o vendedor.',
    build: () => {
      const b = builder();
      b.add('gatilho', 'trigger.payment_confirmed');
      b.add('etiqueta', 'svc.tag_add', { tag: 'pagou' });
      b.add('aviso', 'msg.template', { name: '', lang: 'pt_BR' });
      b.add('notifica', 'int.notify_user', { title: 'Pagamento recebido: pedido {{order.number}}', body: '{{contact.name}} · {{order.total}}' });
      b.add('fim', 'end.finish');
      b.link('gatilho', 'next', 'etiqueta'); b.link('etiqueta', 'next', 'aviso'); b.link('aviso', 'next', 'notifica'); b.link('notifica', 'next', 'fim');
      return { graph: b.graph(), settings: flowSettings.parse({ inactivity: null }) };
    },
  },
  {
    id: 'agente_ia', name: 'Agente de IA com transbordo', category: 'IA',
    description: 'O agente responde dúvidas; se o cliente pedir uma pessoa, chegar ao limite ou houver erro, transfere com resumo.',
    build: () => {
      const b = builder();
      b.add('gatilho', 'trigger.message_received');
      b.add('agente', 'ai.agent', { opening: '' });
      b.add('fim', 'end.csat', {}, -320);
      b.add('humano', 'ai.handoff', {}, 320, 340);
      b.link('gatilho', 'next', 'agente'); b.link('agente', 'resolved', 'fim'); b.link('agente', 'human', 'humano');
      b.link('agente', 'limit', 'humano'); b.link('agente', 'error', 'humano');
      return { graph: b.graph(), settings: flowSettings.parse({}) };
    },
  },
  {
    id: 'lead', name: 'Captura de dados do lead', category: 'Vendas',
    description: 'Pergunta nome e e-mail com validação, atualiza o cadastro, coloca na etapa do CRM e cria uma tarefa para o vendedor.',
    build: () => {
      const b = builder();
      b.add('gatilho', 'trigger.message_received', { match: 'keywords', keywords: ['orçamento', 'preço', 'valor'] });
      b.add('nome', 'msg.question', { text: 'Para te atender melhor, qual é o seu nome?', saveAs: 'nome_lead' });
      b.add('email', 'msg.question', { text: 'E qual é o seu e-mail, {{vars.nome_lead}}?', saveAs: 'email_lead', validation: 'email' });
      b.add('cadastro', 'int.customer_update', { name: '{{vars.nome_lead}}', email: '{{vars.email_lead}}' });
      b.add('crm', 'int.crm_stage', {});
      b.add('tarefa', 'int.task_create', { title: 'Novo lead: {{vars.nome_lead}}', description: 'E-mail: {{vars.email_lead}}' });
      b.add('obrigado', 'msg.text', { text: 'Obrigado! Em instantes alguém da equipe fala com você 💚' });
      b.add('fim', 'end.finish');
      b.link('gatilho', 'next', 'nome'); b.link('nome', 'answered', 'email'); b.link('email', 'answered', 'cadastro');
      b.link('cadastro', 'next', 'crm'); b.link('crm', 'next', 'tarefa'); b.link('tarefa', 'next', 'obrigado'); b.link('obrigado', 'next', 'fim');
      return { graph: b.graph(), settings: flowSettings.parse({}) };
    },
  },
];

export const flowTemplate = (id: string) => FLOW_TEMPLATES.find((t) => t.id === id) ?? null;
