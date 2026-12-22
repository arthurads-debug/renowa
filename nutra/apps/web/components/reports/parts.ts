export const COST_PARTS = [
  ['product', 'Produto'], ['freight', 'Frete'], ['handling', 'Logística'], ['ads', 'Tráfego pago'], ['salary', 'Salário fixo'], ['commission', 'Comissão'], ['tools', 'Ferramentas'], ['tax', 'Impostos'],
] as const;
export type Part = (typeof COST_PARTS)[number][0];
