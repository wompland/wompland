import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { SiteProblem } from './site-problem.ts';

export const CONFIG_FILE = 'wompland.json';
const MAX_BYTES = 64 * 1024;

/**
 * A folder inside the site. The builder empties it and SiteWomp publishes it, so it can be neither
 * the site itself nor anything outside of it.
 */
export const outputSchema = z
  .string()
  .regex(/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/, 'has to be a folder inside the site, such as _site')
  .refine((path) => path.split('/')[0] !== 'node_modules', 'cannot be in node_modules');

const configSchema = z.strictObject({ build: z.string().min(1), output: outputSchema });

/** How to build a site, from `wompland.json` in its root. */
export type SiteConfig = z.infer<typeof configSchema>;

export function parseSiteConfig(text: string): SiteConfig {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SiteProblem(`${CONFIG_FILE} is not valid JSON.`);
  }
  const result = configSchema.safeParse(json);
  if (result.success) return result.data;
  const problems = result.error.issues.map(({ path, message }) => [...path, message].join(' '));
  throw new SiteProblem(`${CONFIG_FILE}: ${problems.join('. ')}.`);
}

export async function readSiteConfig(workspace: string): Promise<SiteConfig> {
  // A build could have put a link here, to have a secret file read and shown in an error.
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(join(workspace, CONFIG_FILE), flags).catch(() => undefined);
  if (file === undefined) throw new SiteProblem(`The site has no ${CONFIG_FILE} in its root.`);
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > MAX_BYTES) {
      throw new SiteProblem(`${CONFIG_FILE} is not a small text file.`);
    }
    return parseSiteConfig(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}
