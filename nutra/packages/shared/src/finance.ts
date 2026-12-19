/** Rótulos da Fase 7 (os valores espelham os checks de order_payments e payables). */
export const PAYMENT_METHODS = ['pix', 'boleto', 'card', 'cash', 'transfer', 'other'] as const;
export const PAYMENT_METHOD: Record<string, string> = {
  pix: 'Pix', boleto: 'Boleto', card: 'Cartão', cash: 'Dinheiro', transfer: 'Transferência', other: 'Outro',
};
/** Formas oferecidas ao lançar a venda; ao receber valem todas. */
export const SALE_PAYMENT_METHODS = ['pix', 'boleto', 'card'] as const;
export const PAYABLE_CATEGORIES = ['goods', 'shipping', 'marketing', 'payroll', 'commission', 'taxes', 'rent', 'software', 'fees', 'other'] as const;
export const PAYABLE_CATEGORY: Record<string, string> = {
  goods: 'Mercadoria', shipping: 'Frete', marketing: 'Marketing e anúncios', payroll: 'Folha de pagamento', commission: 'Comissões pagas',
  taxes: 'Impostos', rent: 'Aluguel', software: 'Sistemas e internet', fees: 'Serviços (contador, taxas)', other: 'Outras despesas',
};
export const PAYABLE_STATUS: Record<string, string> = { open: 'Em aberto', paid: 'Paga', canceled: 'Cancelada' };
