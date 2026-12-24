import { z } from 'zod';

import { outputSchema } from '../site-config.ts';
import { parseSiteName } from '../site.ts';

/** What SiteWomp sends to the builder. The builder checks it too, because it deletes the output. */
export const buildOrderSchema = z.object({
  site: z.string().transform((text, context) => {
    const name = parseSiteName(text);
    if (name !== undefined) return name;
    context.addIssue('is not a site name');
    return z.NEVER;
  }),
  build: z.string().min(1),
  output: outputSchema,
});
export type BuildOrder = z.infer<typeof buildOrderSchema>;

export const buildResultSchema = z.object({ works: z.boolean(), log: z.string() });
export type BuildResult = z.infer<typeof buildResultSchema>;
