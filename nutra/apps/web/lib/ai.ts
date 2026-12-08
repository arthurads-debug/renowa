import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { aiEnv, aiKeyProblem } from './env';

/**
 * IA do Nutra (Claude, da Anthropic). Usada para resumir atendimentos e sugerir respostas.
 * O texto da conversa vai para a API da Anthropic só quando alguém clica no botão (ver SECURITY.md).
 */
export function aiReady(): boolean { return aiEnv() !== null; }

function client() {
  const e = aiEnv();
  if (!e) throw new Error('ANTHROPIC_API_KEY ausente');
  return { c: new Anthropic({ apiKey: e.apiKey, maxRetries: 2, timeout: 60_000 }), model: e.model };
}

async function ask(system: string, user: string, maxTokens = 2000): Promise<string> {
  const { c, model } = client();
  const res = await c.beta.messages.create({
    model, max_tokens: maxTokens, system,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') throw new AiError('A IA não respondeu a esse pedido.');
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
  if (!text) throw new AiError('A IA não devolveu texto. Tente de novo.');
  return text;
}

export class AiError extends Error {}

export function aiErrorMessage(e: unknown): string {
  if (e instanceof AiError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) {
    const why = aiKeyProblem();
    return why
      ? `A chave cadastrada na Vercel (ANTHROPIC_API_KEY) ${why}. Troque o valor e publique de novo.`
      : 'A Anthropic recusou a chave (ANTHROPIC_API_KEY): ela foi apagada, desativada ou copiada pela metade. Crie uma nova em console.anthropic.com › API keys, troque na Vercel e publique de novo.';
  }
  if (e instanceof Anthropic.PermissionDeniedError) return 'A chave da Anthropic não tem permissão para esse modelo.';
  if (e instanceof Anthropic.RateLimitError) return 'Limite de uso da Anthropic atingido. Tente de novo em instantes.';
  if (e instanceof Anthropic.BadRequestError) return /credit/i.test(e.message) ? 'Sem créditos na conta da Anthropic.' : 'A Anthropic recusou o pedido.';
  if (e instanceof Anthropic.APIError) return 'A Anthropic não respondeu agora. Tente de novo.';
  return 'Falha ao falar com a IA.';
}

/** Teste real: uma pergunta curta. */
export async function aiTest(): Promise<string> {
  await ask('Responda apenas com a palavra OK.', 'Teste de conexão do Nutra.', 200);
  return client().model;
}

const SYSTEM = `Você ajuda a equipe de vendas de uma empresa brasileira que vende pelo WhatsApp (pagamento na entrega).
Escreva em português do Brasil, de forma clara e curta. Não invente dados que não estejam na conversa.`;

export function transcript(lines: { who: string; text: string }[]): string {
  return lines.map((l) => `${l.who}: ${l.text}`).join('\n').slice(-30_000);
}

export async function summarize(lines: { who: string; text: string }[]): Promise<string> {
  return ask(SYSTEM, `Resuma este atendimento em até 5 tópicos curtos: o que o cliente quer, dados já confirmados (produto, endereço, pagamento), objeções e o próximo passo.\n\n<conversa>\n${transcript(lines)}\n</conversa>`);
}

export async function suggestReply(lines: { who: string; text: string }[]): Promise<string> {
  return ask(SYSTEM, `Sugira a próxima mensagem do atendente para este cliente. Tom simpático e objetivo, no máximo 3 frases, sem emojis em excesso. Devolva só o texto da mensagem.\n\n<conversa>\n${transcript(lines)}\n</conversa>`, 1000);
}
