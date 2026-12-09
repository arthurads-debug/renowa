import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { flows } from '@nutra/automation-engine';
import { aiEnv } from './env';

/**
 * IA dos fluxos (Claude, da Anthropic). Sem ANTHROPIC_API_KEY o motor recebe `null` e os blocos de IA
 * vão para a saída de erro / transferência com "IA aguardando credenciais" (nada é inventado).
 * - O agente só usa as ferramentas marcadas no cadastro dele; quem executa é o motor (consultas e tarefas com as
 *   permissões de quem publicou o fluxo). A IA nunca recebe chaves, URLs internas nem dados de outros clientes.
 * - Saídas estruturadas com `output_config.format` (json_schema); sem `tool_choice` forçado (recusado nos modelos 5.5).
 * - Preço por milhão de tokens (shared/models.md da documentação da Anthropic, dez/2026): Opus 5.5 US$ 4/20,
 *   Sonnet 5.5 US$ 2/10, Haiku 5.5 US$ 0,10/0,50 (até 100 mil tokens de entrada). Custo guardado em micro-dólares.
 */
const PRICE: Record<string, [number, number]> = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
const UTILITY_MODEL = 'claude-haiku-5-5';

function usageOf(model: string, u: { input_tokens?: number | null; output_tokens?: number | null } | undefined): flows.Usage {
  const tin = Number(u?.input_tokens ?? 0); const tout = Number(u?.output_tokens ?? 0);
  const [pi, po] = PRICE[model] ?? PRICE['claude-opus-5-5']!;
  return { tokensIn: tin, tokensOut: tout, costMicros: Math.round(tin * pi + tout * po) };
}
const add = (a: flows.Usage, b: flows.Usage): flows.Usage => ({ tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut, costMicros: a.costMicros + b.costMicros });

/** Erros da API viram erros do fluxo: temporário (tenta de novo com espera) ou permanente (saída de erro). */
function asFlowError(e: unknown): flows.FlowError {
  if (e instanceof flows.FlowError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new flows.FlowError('permanent', 'A chave da Anthropic foi recusada (confira ANTHROPIC_API_KEY).');
  if (e instanceof Anthropic.BadRequestError) return new flows.FlowError('permanent', /credit/i.test(e.message) ? 'Sem créditos na conta da Anthropic.' : 'A Anthropic recusou o pedido.');
  if (e instanceof Anthropic.RateLimitError) return new flows.FlowError('transient', 'Limite de uso da Anthropic: nova tentativa em instantes.');
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new flows.FlowError('transient', 'A IA demorou demais para responder.', 'timeout');
  if (e instanceof Anthropic.APIError) return new flows.FlowError('transient', 'A Anthropic não respondeu agora.');
  return new flows.FlowError('transient', 'Falha ao falar com a IA.');
}

function textOf(res: Anthropic.Message): string {
  return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
}
function checkStop(res: Anthropic.Message) {
  if (res.stop_reason === 'refusal') throw new flows.FlowError('permanent', 'A IA não respondeu a esta mensagem (recusa de segurança).');
}

const TOOL_DEFS: Record<string, { description: string; schema: Record<string, unknown> }> = {
  consultar_pedido: { description: 'Consulta um pedido do cliente desta conversa (o mais recente, ou pelo número). Devolve número, itens, total e situação.',
    schema: { type: 'object', properties: { numero: { type: 'string', description: 'Número do pedido, se o cliente informou; vazio para o mais recente.' } }, required: ['numero'], additionalProperties: false } },
  consultar_entrega: { description: 'Consulta a entrega (situação, transportadora e código de rastreio) de um pedido do cliente desta conversa.',
    schema: { type: 'object', properties: { numero: { type: 'string', description: 'Número do pedido; vazio para o mais recente.' } }, required: ['numero'], additionalProperties: false } },
  consultar_pagamento: { description: 'Consulta o pagamento (situação, recebido e a receber) de um pedido do cliente desta conversa.',
    schema: { type: 'object', properties: { numero: { type: 'string', description: 'Número do pedido; vazio para o mais recente.' } }, required: ['numero'], additionalProperties: false } },
  criar_tarefa: { description: 'Cria uma tarefa para a equipe resolver depois (ex.: troca, reclamação, pedido especial).',
    schema: { type: 'object', properties: { titulo: { type: 'string' }, descricao: { type: 'string' } }, required: ['titulo', 'descricao'], additionalProperties: false } },
  salvar_dado: { description: 'Guarda um dado informado pelo cliente numa variável do fluxo (nome em minúsculas com _).',
    schema: { type: 'object', properties: { nome: { type: 'string' }, valor: { type: 'string' } }, required: ['nome', 'valor'], additionalProperties: false } },
  transferir_humano: { description: 'Passa a conversa para uma pessoa da equipe. Use quando o cliente pedir, quando não souber responder com segurança ou em reclamações sérias.',
    schema: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'], additionalProperties: false } },
  marcar_resolvido: { description: 'Use quando a dúvida do cliente foi respondida e ele não precisa de mais nada.',
    schema: { type: 'object', properties: { resumo: { type: 'string' } }, required: ['resumo'], additionalProperties: false } },
};

function knowledgeBlock(k: { title: string; content: string }[]): string {
  if (!k.length) return '';
  return `\n\n<base_de_conhecimento>\n${k.map((d) => `<documento titulo="${d.title.replace(/"/g, "'")}">\n${d.content.slice(0, 40_000)}\n</documento>`).join('\n').slice(0, 150_000)}\n</base_de_conhecimento>`;
}

export function flowAi(): flows.FlowAi | null {
  const env = aiEnv();
  if (!env) return null;
  const client = new Anthropic({ apiKey: env.apiKey, maxRetries: 1 });
  const call = async (p: Anthropic.MessageCreateParamsNonStreaming, timeoutMs: number) => {
    try { const res = await client.messages.create(p, { timeout: timeoutMs }); checkStop(res); return res; }
    catch (e) { throw asFlowError(e); }
  };
  const json = async <T>(model: string, system: string, user: string, schema: Record<string, unknown>, maxTokens = 1500): Promise<{ value: T; usage: flows.Usage }> => {
    const res = await call({ model, max_tokens: maxTokens, system, output_config: { effort: 'low', format: { type: 'json_schema', schema } }, messages: [{ role: 'user', content: user }] }, 45_000);
    try { return { value: JSON.parse(textOf(res)) as T, usage: usageOf(model, res.usage) }; }
    catch { throw new flows.FlowError('permanent', 'A IA devolveu uma resposta fora do formato esperado.'); }
  };

  return {
    async agent({ agent, knowledge, history, context, runTool }) {
      const tools: Anthropic.Tool[] = [...agent.tools.filter((t) => TOOL_DEFS[t]), 'marcar_resolvido'].map((name) => ({
        name, description: TOOL_DEFS[name]!.description, input_schema: TOOL_DEFS[name]!.schema as Anthropic.Tool['input_schema'], strict: true,
      }));
      const system = `${agent.instructions}

Regras fixas do Nutra:
- Você conversa pelo WhatsApp com um cliente de uma empresa brasileira. Responda em português do Brasil, curto e cordial (até 3 frases).
- Use só as informações da base de conhecimento, do contexto e das ferramentas. Se não souber, diga que vai chamar alguém e use transferir_humano.
- Nunca invente preço, prazo, situação de pedido ou política. Nunca peça senha, cartão ou dados bancários.
- Quando a dúvida estiver resolvida, use marcar_resolvido e despeça-se.

<contexto_do_cliente>
${context.slice(0, 6000)}
</contexto_do_cliente>${knowledgeBlock(knowledge)}`;
      const messages: Anthropic.MessageParam[] = [];
      for (const h of history) {
        const last = messages.at(-1);
        if (last && last.role === h.role && typeof last.content === 'string') last.content = `${last.content}\n${h.text}`;
        else messages.push({ role: h.role, content: h.text || '…' });
      }
      if (messages[0]?.role !== 'user') messages.unshift({ role: 'user', content: '(início da conversa)' });
      let usage = flows.NO_USAGE; let outcome: 'continue' | 'resolved' | 'human' = 'continue';
      const deadline = Date.now() + agent.timeoutSeconds * 1000;
      for (let round = 0; round < 5; round++) {
        const left = deadline - Date.now();
        if (left < 2000) throw new flows.FlowError('permanent', 'O agente passou do tempo limite.', 'timeout');
        const res = await call({ model: agent.model, max_tokens: agent.maxTokens, system, tools, messages, output_config: { effort: 'low' } }, left);
        usage = add(usage, usageOf(agent.model, res.usage));
        const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        if (res.stop_reason !== 'tool_use' || !uses.length) {
          const reply = textOf(res);
          if (!reply && outcome === 'continue') throw new flows.FlowError('permanent', 'A IA não devolveu resposta.');
          return { reply, outcome, usage };
        }
        messages.push({ role: 'assistant', content: res.content });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const u of uses) {
          const input = (u.input ?? {}) as Record<string, unknown>;
          let out: string;
          if (u.name === 'marcar_resolvido') { outcome = 'resolved'; out = 'Ok. Despeça-se do cliente em uma frase.'; }
          else {
            try { out = await runTool(u.name, input); } catch (e) { out = `Não foi possível agora: ${(e as Error).message}`.slice(0, 300); }
            if (u.name === 'transferir_humano') outcome = 'human';
          }
          results.push({ type: 'tool_result', tool_use_id: u.id, content: out.slice(0, 8000) });
        }
        messages.push({ role: 'user', content: results });
      }
      throw new flows.FlowError('permanent', 'O agente usou ferramentas demais sem responder.');
    },

    async classify({ text, categories }) {
      const ids = categories.map((c) => c.id);
      const { value, usage } = await json<{ categoria: string }>(UTILITY_MODEL,
        'Classifique a mensagem do cliente em UMA das categorias. Se nenhuma servir com clareza, responda "nenhuma".',
        `Categorias:\n${categories.map((c) => `- ${c.id}: ${c.label}${c.description ? ` — ${c.description}` : ''}`).join('\n')}\n\nMensagem:\n${text.slice(0, 4000)}`,
        { type: 'object', properties: { categoria: { type: 'string', enum: [...ids, 'nenhuma'] } }, required: ['categoria'], additionalProperties: false }, 300);
      return { id: ids.includes(value.categoria) ? value.categoria : null, usage };
    },

    async summarize({ lines }) {
      const model = UTILITY_MODEL;
      const res = await call({ model, max_tokens: 800, output_config: { effort: 'low' },
        system: 'Resuma o atendimento para a equipe em até 5 linhas, em português do Brasil: o que o cliente quer, o que já foi feito e o que falta. Não invente.',
        messages: [{ role: 'user', content: lines.map((l) => `${l.who}: ${l.text}`).join('\n').slice(-30_000) || '(sem mensagens)' }] }, 45_000);
      return { text: textOf(res).slice(0, 2000), usage: usageOf(model, res.usage) };
    },

    async extract({ text, fields }) {
      const props = Object.fromEntries(fields.map((f) => [f.name, { type: ['number', 'integer'].includes(f.type) ? ['number', 'null'] : f.type === 'boolean' ? ['boolean', 'null'] : ['string', 'null'],
        description: f.description || f.name }]));
      const { value, usage } = await json<Record<string, unknown>>(UTILITY_MODEL,
        'Extraia os campos pedidos do texto do cliente. Use null quando o dado não estiver claramente no texto. Não invente.',
        text.slice(0, 8000), { type: 'object', properties: props, required: fields.map((f) => f.name), additionalProperties: false }, 800);
      return { values: value, usage };
    },

    async knowledge({ agent, knowledge, question }) {
      if (!knowledge.length) return { answer: null, usage: flows.NO_USAGE };
      const { value, usage } = await json<{ encontrou: boolean; resposta: string }>(agent.model,
        `${agent.instructions}\n\nResponda à pergunta do cliente usando SOMENTE a base de conhecimento abaixo, em português do Brasil, em até 3 frases. Se a resposta não estiver na base, marque encontrou=false.${knowledgeBlock(knowledge)}`,
        question.slice(0, 4000), { type: 'object', properties: { encontrou: { type: 'boolean' }, resposta: { type: 'string' } }, required: ['encontrou', 'resposta'], additionalProperties: false },
        agent.maxTokens);
      return { answer: value.encontrou && value.resposta.trim() ? value.resposta.trim().slice(0, 4000) : null, usage };
    },
  };
}
