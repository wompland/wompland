import { log } from '@wompland/telemetry';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

export class NotFoundError extends Error {}

/** The request conflicts with stored state, such as a slug another pipe publishes. */
export class ConflictError extends Error {}

/** The JSON answer for an error a route threw: its message and the status it means. */
export function errorResponse(error: Error, c: Context): Response | Promise<Response> {
  if (error instanceof HTTPException) return error.getResponse();
  if (error instanceof z.ZodError) return c.json({ error: z.prettifyError(error) }, 400);
  if (error instanceof SyntaxError) return c.json({ error: `Invalid JSON: ${error.message}` }, 400);
  if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
  if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
  log.error(`${c.req.method} ${c.req.path} failed`, error);
  return c.json({ error: 'Internal server error' }, 500);
}
