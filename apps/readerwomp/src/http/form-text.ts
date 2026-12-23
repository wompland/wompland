import type { Context } from 'hono';

/** A field of the form that was sent, or nothing when the form lacks it. */
export async function formText(c: Context, name: string): Promise<string> {
  const value = (await c.req.parseBody())[name];
  return typeof value === 'string' ? value : '';
}
