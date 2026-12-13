import { z } from 'zod';

export function parseEmail(value: string | undefined): string | undefined {
  const parsed = z.email().safeParse(value?.trim());
  return parsed.success ? parsed.data.toLowerCase() : undefined;
}

export function stringField(form: Record<string, unknown>, name: string): string | undefined {
  const value = form[name];
  return typeof value === 'string' ? value : undefined;
}
