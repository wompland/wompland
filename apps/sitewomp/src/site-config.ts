import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { FIELD_TYPES } from './content/fields.ts';
import { parseFilePath } from './file-path.ts';
import { SiteProblem } from './site-problem.ts';

export const CONFIG_FILE = 'wompland.json';
export const USUAL_OUTPUT = '_site';
const MAX_BYTES = 64 * 1024;

/**
 * A folder inside the site. The builder empties it and SiteWomp publishes it, so it can be neither
 * the site itself nor anything outside of it.
 */
export const outputSchema = z
  .string()
  .regex(/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/, 'has to be a folder inside the site, such as _site')
  .refine((path) => path.split('/')[0] !== 'node_modules', 'cannot be in node_modules');

/** Is in the addresses of the admin, and in its headings. */
const nameSchema = z
  .string()
  .regex(/^[\w-]+$/, 'has to be of letters, digits, hyphens and underscores');

const folderSchema = z
  .string()
  .refine((path) => parseFilePath(path) !== undefined, 'has to be a folder inside the site');

const fieldSchema = z
  .strictObject({
    type: z.enum(FIELD_TYPES),
    label: z.string().min(1).optional(),
    hint: z.string().optional(),
    /** What a person can choose from. */
    options: z.array(z.string().min(1)).min(1).optional(),
  })
  .refine(({ type, options }) => type !== 'choice' || options !== undefined, 'needs options');

const collectionSchema = z
  .strictObject({
    /** Whether 11ty-mdweb knows what is in it. SiteWomp then knows all of its fields too. */
    type: z.enum(['custom', 'posts', 'pages', 'wiki']).default('custom'),
    folder: folderSchema,
    label: z.string().min(1).optional(),
    /**
     * From the front matter. In a custom collection, the first one names each entry in lists, and gives a
     * new one its file name.
     */
    fields: z.record(nameSchema, z.union([z.enum(FIELD_TYPES), fieldSchema])).default({}),
  })
  .refine(
    ({ type, fields }) => type !== 'custom' || Object.keys(fields).length > 0,
    'has to name at least one field',
  );

/** So that no entry is in two lists. */
function haveOwnFolders(collections: Record<string, { folder: string }>): boolean {
  const folders = Object.values(collections).map(({ folder }) => folder);
  return new Set(folders).size === folders.length;
}

const mediaSchema = z.strictObject({
  folder: folderSchema,
  /** Where the site publishes the folder, such as `/uploads/`. */
  address: z.string().regex(/^\/([\w.-]+\/)*$/, 'has to start and end with a slash'),
});

const configSchema = z.strictObject({
  build: z.string().min(1),
  output: outputSchema,
  /** How a person writes, until they choose the other way on the page itself. */
  editor: z.enum(['visual', 'markdown']).default('visual'),
  media: mediaSchema.optional(),
  /** The settings of an 11ty-mdweb site, such as `content/_data/site.json`. */
  settings: folderSchema.optional(),
  collections: z
    .record(nameSchema, collectionSchema)
    .refine(haveOwnFolders, 'need a folder each, and two have the same one')
    .default({}),
});

/** A folder of Markdown files that people edit in the admin. */
export type Collection = z.infer<typeof collectionSchema>;

/** The folder of the pictures and other files that people add. */
export type Media = z.infer<typeof mediaSchema>;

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

/** The output folder, or the usual one for a site that cannot say it until someone repairs its config. */
export async function outputOf(workspace: string): Promise<string> {
  try {
    return (await readSiteConfig(workspace)).output;
  } catch (error) {
    if (!(error instanceof SiteProblem)) throw error;
    return USUAL_OUTPUT;
  }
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
