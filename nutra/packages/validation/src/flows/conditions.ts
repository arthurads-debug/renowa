import { z } from 'zod';
import { FLOW_LIMITS, norm } from './common';
import { getPath, renderTemplate, stringify } from './variables';

export const CONDITION_OPS = {
  eq: 'é igual a', neq: 'é diferente de', contains: 'contém', not_contains: 'não contém', starts_with: 'começa com', ends_with: 'termina com',
  gt: 'maior que', gte: 'maior ou igual a', lt: 'menor que', lte: 'menor ou igual a', empty: 'está vazio', not_empty: 'está preenchido',
  in_list: 'está na lista (separe por vírgula)',
} as const;
export type ConditionOp = keyof typeof CONDITION_OPS;
export const UNARY_OPS: ReadonlySet<ConditionOp> = new Set(['empty', 'not_empty']);

export const condition = z.object({
  left: z.string().trim().min(1, 'escolha a variável').max(200),
  op: z.enum(Object.keys(CONDITION_OPS) as [ConditionOp, ...ConditionOp[]]).default('eq'),
  right: z.string().max(500).default(''),
});
export type Condition = z.infer<typeof condition>;
export const conditionList = z.array(condition).min(1, 'adicione pelo menos uma condição').max(FLOW_LIMITS.conditions);

const num = (s: string) => {
  const t = s.trim().replace(/^R\$\s*/i, '');
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : null;
};

/** Lado esquerdo: caminho de variável (`contact.name`) ou texto com `{{ }}`. */
const leftValue = (left: string, ctx: unknown) => (left.includes('{{') ? renderTemplate(left, ctx) : stringify(getPath(ctx, left.trim())));

export function evalCondition(c: Condition, ctx: unknown): boolean {
  const l = leftValue(c.left, ctx);
  const r = renderTemplate(c.right, ctx);
  const ln = num(l); const rn = num(r);
  const a = norm(l); const b = norm(r);
  switch (c.op) {
    case 'eq': return ln !== null && rn !== null ? ln === rn : a === b;
    case 'neq': return ln !== null && rn !== null ? ln !== rn : a !== b;
    case 'contains': return b.length > 0 && a.includes(b);
    case 'not_contains': return !(b.length > 0 && a.includes(b));
    case 'starts_with': return a.startsWith(b);
    case 'ends_with': return a.endsWith(b);
    case 'gt': return ln !== null && rn !== null && ln > rn;
    case 'gte': return ln !== null && rn !== null && ln >= rn;
    case 'lt': return ln !== null && rn !== null && ln < rn;
    case 'lte': return ln !== null && rn !== null && ln <= rn;
    case 'empty': return a === '';
    case 'not_empty': return a !== '';
    case 'in_list': return r.split(',').map(norm).filter(Boolean).includes(a);
  }
}

export function evalGroup(conds: Condition[], combinator: 'and' | 'or', ctx: unknown): boolean {
  return combinator === 'and' ? conds.every((c) => evalCondition(c, ctx)) : conds.some((c) => evalCondition(c, ctx));
}
