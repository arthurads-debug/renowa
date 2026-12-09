/**
 * Validação das entradas (Zod), um arquivo por módulo. Tudo o que o sistema recebe passa por aqui
 * antes de chegar ao domínio. `common.ts` guarda ajudantes internos e não é exportado.
 */
import { z } from 'zod';

export { z };
export * from './organizations';
export * from './commercial';
export * from './logistics';
export * from './finance';
export * from './conversations';
export * from './marketing';
export * from './whatsapp';
export * from './automations';
export * from './notifications';
export * from './invoices';
export * from './inventory';
export * from './claudia';
export * from './funnel';
export * from './flows';
