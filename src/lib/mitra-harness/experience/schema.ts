import { z } from 'zod';
import {
  EXPERIENCE_SCOPES,
  EXPERIENCE_STATUSES,
  MAX_EXPERIENCE_CHARS,
  MAX_TRIGGER_CHARS,
  MIN_EXPERIENCE_CHARS,
  MIN_TRIGGER_CHARS,
} from './rules';

export const experienceCreateSchema = z.object({
  scope: z.enum(EXPERIENCE_SCOPES).default('workflow'),
  trigger: z.string().trim().min(MIN_TRIGGER_CHARS).max(MAX_TRIGGER_CHARS * 2),
  rule: z.string().trim().min(MIN_EXPERIENCE_CHARS).max(MAX_EXPERIENCE_CHARS * 2),
});

export const experiencePatchSchema = z
  .object({
    scope: z.enum(EXPERIENCE_SCOPES).optional(),
    trigger: z.string().trim().min(MIN_TRIGGER_CHARS).max(MAX_TRIGGER_CHARS * 2).optional(),
    rule: z.string().trim().min(MIN_EXPERIENCE_CHARS).max(MAX_EXPERIENCE_CHARS * 2).optional(),
    status: z.enum(EXPERIENCE_STATUSES).optional(),
  })
  .refine((d) => d.scope !== undefined || d.trigger !== undefined || d.rule !== undefined || d.status !== undefined, {
    message: 'Provide at least one field to update.',
  });
