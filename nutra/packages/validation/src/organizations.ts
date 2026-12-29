/** Organização, operações, equipe (membros e cargos) e auditoria. */
import { z } from 'zod';
import { ROLE_KEYS, type RoleKey } from '@nutra/shared';

export const slug = z.string().trim().toLowerCase().min(2).max(60).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use letras minúsculas, números e hífens');
export const uuid = z.string().uuid();
export const roleKey = z.enum(ROLE_KEYS as [RoleKey, ...RoleKey[]]);

export const createOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  slug,
});
export const updateOrganizationInput = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); return true; } catch { return false; } }, 'fuso inválido'),
});
export const createOperationInput = z.object({ name: z.string().trim().min(2).max(120), slug });
export const addMemberInput = z.object({ email: z.string().trim().email().max(254), role: roleKey });
export const changeRoleInput = z.object({ membershipId: uuid, role: roleKey });
export const memberStatusInput = z.object({ membershipId: uuid, status: z.enum(['active', 'suspended']) });
/** Senha inicial: mesmas regras do login; o bcrypt do Supabase Auth só aceita até 72 bytes. */
export const firstPasswordInput = z.object({ membershipId: uuid, password: z.string().min(8).refine((v) => new TextEncoder().encode(v).length <= 72) });
export const auditFilter = z.object({
  entityType: z.string().max(60).optional(),
  action: z.string().max(80).optional(),
  actorUserId: uuid.optional(),
  before: z.coerce.number().int().positive().optional(),   // cursor = id
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
