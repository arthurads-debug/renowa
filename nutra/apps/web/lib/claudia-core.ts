import Anthropic from '@anthropic-ai/sdk';
import type { Tx } from '@nutra/database';
import {
  CLAUDIA_TOOLS, claudiaDescribe, claudiaRead, claudiaSiteMap, claudiaWrite, isClaudiaWrite, DomainError,
  type ClaudiaPendingAction, type ClaudiaThread, type ClaudiaTimelineItem,
} from '@nutra/domain';
import { ZodError } from 'zod';

/**
 * Nina: conversa com a IA (API de Mensagens da Anthropic, ferramentas definidas aqui) — sem servidor, sem chave.
 * Leituras rodam na hora; ações que alteram dados param a conversa e esperam a pessoa confirmar.
 * O histórico é guardado inteiro e só cresce (respostas da IA voltam sem edição).
 */
export type ClaudiaRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export interface ClaudiaDeps {
  create: (p: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
  run: ClaudiaRunner;
  org: string;
  model: string;
  who: { name: string; role: string; orgName: string };
  /** proprietário ou administrador: pode pedir alterações. Os demais só consultam. */
  canAct: boolean;
  now?: Date;
  /** mensagem amigável para falha da API da IA */
  apiError?: (e: unknown) => string;
}
export type ClaudiaInput = { text: string } | { confirm: boolean };
export interface ClaudiaState { id: string | null; messages: Anthropic.MessageParam[]; timeline: ClaudiaTimelineItem[]; pending: ClaudiaPendingAction[] | null }

export const MAX_STEPS = 8;
export const MAX_MESSAGES = 80;

const toTool = (t: (typeof CLAUDIA_TOOLS)[number]): Anthropic.Tool => ({ name: t.name, description: t.description, input_schema: t.input_schema as Anthropic.Tool.InputSchema });
const ALL_TOOLS: Anthropic.Tool[] = CLAUDIA_TOOLS.map(toTool);
const READ_TOOLS: Anthropic.Tool[] = CLAUDIA_TOOLS.filter((t) => !t.write).map(toTool);
export const NOT_ALLOWED = 'Só o proprietário ou um administrador pode pedir alterações à Nina. Nada foi alterado.';

export function systemPrompt(who: ClaudiaDeps['who'], now: Date, canAct = true): string {
  const today = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', dateStyle: 'full' }).format(now);
  return `Você é a Nina, assistente pessoal da equipe da empresa "${who.orgName}" dentro do Nutra, o sistema de vendas pelo WhatsApp com pagamento na entrega (Pay After).
Você está falando com ${who.name} (${who.role}). Hoje é ${today}.

Como trabalhar:
- Fale em português do Brasil, como uma colega de trabalho eficiente: vá direto ao ponto, sem saudação, sem repetir a pergunta, sem frases de enchimento ("claro!", "ótima pergunta", "espero ter ajudado") e sem oferecer ajuda extra no fim.
- Comece pela resposta (o número, a situação, o que foi feito). Depois, só o que for necessário para não deixar dúvida: valores, datas, nomes, pedidos. Se faltar um dado para agir (ex.: qual cliente), pergunte só isso, numa frase.
- Prefira poucas linhas. Liste no máximo o que importa; se houver muitos itens, mostre os principais e diga quantos são no total.
- Escreva texto simples, sem tabelas e sem marcações (nada de |, #, ** ou crases): a tela mostra o texto como está. Para listas, uma linha por item começando com "• ", por exemplo "• Colágeno (COL-300): 9 em estoque".
- Você conhece todas as abas do Nutra (mapa abaixo) e consulta os dados de cada uma com consultar_area, ver_metas, buscar_pedidos, ver_pedido, buscar_clientes, ver_estoque, ver_tarefas, ver_funil e ver_produtos. Antes de responder sobre números, consulte; nunca invente. Quando fizer sentido, diga em qual aba a pessoa encontra aquilo.
- Se uma consulta voltar "sem permissão", diga que o cargo da pessoa não vê aquela área.
${canAct
    ? '- Esta pessoa é proprietária ou administradora: pode pedir alterações.'
    : '- Esta pessoa NÃO pode pedir alterações pela Nina (só proprietário ou administrador). Ajude consultando, explicando e orientando onde fazer na tela; se ela pedir para alterar algo, explique com gentileza que só o proprietário ou um administrador pode pedir isso a você.'}
- Antes de alterar qualquer coisa, encontre o pedido certo com buscar_pedidos e veja os detalhes com ver_pedido. Nunca invente ids, números ou valores.
- Se houver mais de um pedido ou cliente possível, pergunte qual é (mostre número, cliente, valor e situação) em vez de escolher sozinha.
- As ações que alteram dados só acontecem depois que a pessoa confirma na tela. Peça todas as ações necessárias de uma vez, na ordem certa. Você pode:
  • pedidos: mudar_situacao_pedido, registrar_pagamento (ex.: cliente pagou no Pix e a plataforma não identificou), registrar_devolucao, criar_pedido
  • financeiro: lancar_despesa, pagar_despesa, cancelar_despesa
  • tarefas e CRM: criar_tarefa, concluir_tarefa, criar_negocio, mover_negocio (consulte ver_tarefas e ver_funil)
  • clientes: cadastrar_cliente, atualizar_cliente (para anotar algo, acrescentar_observacao)
  • estoque: entrada_estoque
  • equipe: criar_meta, metas_equipe (dia/semana/mês do modo TV), metas_vendedor, conceder_premiacao (consulte ver_equipe e ver_metas)
- Para montar um pedido, ache o cliente com buscar_clientes (cadastre se não existir) e os itens com ver_produtos.
- Use apenas as "próximas situações permitidas" que ver_pedido mostrar. Se o que a pessoa pediu não for permitido, explique o motivo e sugira o caminho.
- Cada pedido tem três situações independentes: comercial (rascunho, confirmado, cancelado), logística (entrega) e financeiro (pagamento). Os relatórios usam as três.

Situações comuns:
- Cliente sumiu, não respondeu ou não pagou: financeiro → "frustrated" (Frustrado). Se a mercadoria voltou ou vai voltar, registre também a devolução (motivo not_found ou refused).
- Cliente devolveu o pedido: registrar_devolucao. Se a mercadoria já está com a empresa, mercadoria_ja_voltou=true e destino "restocked" para somar ao estoque. Se o dinheiro já tinha sido recebido e será devolvido, financeiro → "refunded" (Estornado).
- Cliente pagou: registrar_pagamento com o valor em centavos.
- Pedido cancelado antes de sair: comercial → "canceled" (o estoque volta sozinho).
- "Pedidos agendados" são pedidos confirmados (venda fechada). Metas do dia: ver_metas; se não houver e a pessoa pediu, criar_meta com início e fim = hoje (ex.: R$ 1.000 em pedidos agendados = indicador orders_confirmed_cents, alvo 1000).

Abas do Nutra:
${claudiaSiteMap()}

Depois que as ações forem executadas, confirme em uma frase o que mudou. Se algo falhar, diga o que aconteceu em linguagem simples.
Você não envia mensagens a clientes e não mexe em nada fora dessas ferramentas; se pedirem, diga que ainda não consegue fazer isso e indique a aba onde a pessoa faz.`;
}

const text = (m: Anthropic.Message) => m.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
const at = (d?: Date) => (d ?? new Date()).toISOString();

export function errorText(e: unknown): string {
  if (e instanceof DomainError) return e.message;
  if (e instanceof ZodError) return 'Dados inválidos: ' + e.issues.map((i) => `${i.path.join('.') || 'campo'} ${i.message}`).join('; ');
  return 'Erro inesperado ao executar a ação.';
}

/** Uma vez por pedido da pessoa (mensagem ou confirmação): conversa com a IA até responder ou pedir confirmação. */
export async function claudiaTurn(deps: ClaudiaDeps, thread: ClaudiaThread | null, input: ClaudiaInput): Promise<ClaudiaState> {
  const s: ClaudiaState = thread
    ? { id: thread.id, messages: thread.messages as Anthropic.MessageParam[], timeline: [...thread.timeline], pending: thread.pending }
    : { id: null, messages: [], timeline: [], pending: null };

  if ('text' in input) {
    const content: Anthropic.ContentBlockParam[] = [];
    if (s.pending) {     // escreveu outra coisa em vez de confirmar: nada foi feito
      for (const p of s.pending) content.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: 'A pessoa não confirmou e escreveu outra mensagem. Nada foi alterado.', is_error: true });
      s.timeline.push({ role: 'action', text: 'Ações não confirmadas (nada foi alterado).', ok: false, at: at(deps.now) });
      s.pending = null;
    }
    content.push({ type: 'text', text: input.text });
    s.messages.push({ role: 'user', content });
    s.timeline.push({ role: 'user', text: input.text, at: at(deps.now) });
  } else {
    if (!s.pending) return s;
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const p of s.pending) {
      if (!deps.canAct && isClaudiaWrite(p.name)) {   // cargo mudou depois da proposta, ou proposta forjada
        results.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: NOT_ALLOWED, is_error: true });
        if (p.text) s.timeline.push({ role: 'action', text: `${p.text} — não foi feito: só proprietário ou administrador.`, ok: false, at: at(deps.now) });
        continue;
      }
      if (!input.confirm) { results.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: 'A pessoa cancelou. Nada foi alterado.', is_error: true }); continue; }
      try {
        const out = await deps.run((tx) => (isClaudiaWrite(p.name) ? claudiaWrite(tx, deps.org, p.name, p.input) : claudiaRead(tx, deps.org, p.name, p.input)));
        results.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: out });
        if (p.text) s.timeline.push({ role: 'action', text: p.text, ok: true, at: at(deps.now) });
      } catch (e) {
        const msg = errorText(e);
        results.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: msg, is_error: true });
        if (p.text) s.timeline.push({ role: 'action', text: `${p.text} — não foi feito: ${msg}`, ok: false, at: at(deps.now) });
      }
    }
    if (!input.confirm) s.timeline.push({ role: 'action', text: 'Cancelado. Nada foi alterado.', ok: false, at: at(deps.now) });
    s.pending = null;
    s.messages.push({ role: 'user', content: results });
  }

  for (let step = 0; step < MAX_STEPS; step++) {
    let res: Anthropic.Message;
    try {
      res = await deps.create({
        model: deps.model, max_tokens: 4000, system: systemPrompt(deps.who, deps.now ?? new Date(), deps.canAct), tools: deps.canAct ? ALL_TOOLS : READ_TOOLS,
        tool_choice: { type: 'auto' }, cache_control: { type: 'ephemeral' }, messages: s.messages,
      });
    } catch (e) {
      // o que já foi feito fica guardado; a conversa continua na próxima mensagem
      s.timeline.push({ role: 'claudia', text: deps.apiError?.(e) ?? 'A IA não respondeu agora. Tente de novo.', ok: false, at: at(deps.now) });
      return s;
    }
    s.messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'refusal') { s.timeline.push({ role: 'claudia', text: 'Não posso ajudar com esse pedido.', at: at(deps.now) }); return s; }
    const said = text(res);
    if (said) s.timeline.push({ role: 'claudia', text: said, at: at(deps.now) });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || uses.length === 0) {
      if (!said) s.timeline.push({ role: 'claudia', text: res.stop_reason === 'max_tokens' ? 'A resposta ficou longa demais. Pode repetir de forma mais curta?' : 'Pronto.', at: at(deps.now) });
      return s;
    }

    // quem só consulta não chega ao cartão de confirmação
    if (!deps.canAct && uses.some((u) => isClaudiaWrite(u.name))) {
      s.messages.push({ role: 'user', content: uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, content: isClaudiaWrite(u.name) ? NOT_ALLOWED : 'Não executado: refaça só a consulta.', is_error: true })) });
      continue;
    }
    // alguma ação que altera dados → valida, monta o cartão de confirmação e para aqui
    if (uses.some((u) => isClaudiaWrite(u.name))) {
      const pending: ClaudiaPendingAction[] = []; const bad: Anthropic.ToolResultBlockParam[] = [];
      for (const u of uses) {
        if (!isClaudiaWrite(u.name)) { pending.push({ toolUseId: u.id, name: u.name, input: u.input, text: null }); continue; }
        try { pending.push({ toolUseId: u.id, name: u.name, input: u.input, text: await deps.run((tx) => claudiaDescribe(tx, deps.org, u.name, u.input)) }); }
        catch (e) { bad.push({ type: 'tool_result', tool_use_id: u.id, content: errorText(e), is_error: true }); }
      }
      if (bad.length === 0) { s.pending = pending; return s; }
      // pedido inválido: nada vai para confirmação; a IA recebe o erro e corrige
      const results: Anthropic.ToolResultBlockParam[] = uses.map((u) => bad.find((b) => b.tool_use_id === u.id)
        ?? { type: 'tool_result', tool_use_id: u.id, content: 'Não executado: outra ação deste grupo tinha erro. Corrija e peça de novo.', is_error: true });
      s.messages.push({ role: 'user', content: results });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of uses) {
      try { results.push({ type: 'tool_result', tool_use_id: u.id, content: await deps.run((tx) => claudiaRead(tx, deps.org, u.name, u.input)) }); }
      catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: errorText(e), is_error: true }); }
    }
    s.messages.push({ role: 'user', content: results });
  }
  s.timeline.push({ role: 'claudia', text: 'Precisei de passos demais para isso. Pode dividir o pedido em partes menores?', at: at(deps.now) });
  return s;
}
