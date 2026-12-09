import { z } from 'zod';

/** Zod building blocks shared by every module. Enum values mirror the database enums of the same name. */

export const Id = z.string().uuid();

export const CATEGORIES = [
  'social_media',
  'content',
  'design',
  'performance_marketing',
  'ai_automation',
  'marketing',
  'admin_secretarial',
  'office_management',
  'human_resources',
  'accounting',
  'sales',
  'customer_service',
] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'freelance', 'internship'] as const;
export const WORKPLACES = ['onsite', 'remote', 'hybrid'] as const;

/** A trimmed, non-empty line of text up to `max` characters. */
export const line = (max: number) => z.string().trim().min(1).max(max);

/** HH:MM, 24-hour. */
export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
