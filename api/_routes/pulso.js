// GET /api/pulso — rotina diária (crons no vercel.json) que mantém o banco em uso.
// O plano gratuito da Upstash desliga bancos sem uso (aconteceu em dez/2026). Só mexe na chave renowa:pulso.
// É pública e não devolve dados: grava no máximo uma vez a cada 12 horas.
import { json, fail } from "../_lib/http.js";
import { kvGetJSON, kvSetJSON, storeEnabled } from "../_lib/store.js";

const KEY = "renowa:pulso";

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "Método não permitido" });
  try {
    if (!storeEnabled()) return json(res, 503, { error: "Banco de dados não configurado." });
    const last = Date.parse((await kvGetJSON(KEY))?.at) || 0;
    if (Date.now() - last > 12 * 3600_000) await kvSetJSON(KEY, { at: new Date().toISOString() });
    return json(res, 200, { ok: true });
  } catch (err) {
    return fail(res, err);
  }
}
