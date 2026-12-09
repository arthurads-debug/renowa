/** Conexão do número do WhatsApp à organização. */
import { z } from 'zod';
import { digits } from './common';
import { uuid } from './organizations';

export const waSendInput = z.object({ conversationId: uuid, body: z.string().trim().min(1, 'escreva a mensagem').max(4096) });
export const waConnectInput = z.object({ phoneNumberId: z.string().regex(/^[0-9]{5,30}$/), wabaId: z.string().regex(/^[0-9]{5,30}$/), display: z.string().trim().max(40).default('') });
export const waAccountInput = z.object({ wabaId: z.preprocess(digits, z.string().regex(/^[0-9]{5,30}$/, 'o ID da conta do WhatsApp tem só números')) });
