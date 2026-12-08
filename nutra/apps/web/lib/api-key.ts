/** Tolera erros comuns ao colar a chave: espaços, quebras de linha, aspas e "ANTHROPIC_API_KEY=" junto. */
export function cleanApiKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const k = raw.replace(/^\s*(export\s+)?ANTHROPIC_API_KEY\s*[=:]\s*/i, '').replace(/\s+/g, '').replace(/^['"`]+|['"`]+$/g, '');
  return k || null;
}
