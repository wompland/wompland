import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { FilePath } from './file-path.ts';
import { CONFIG_FILE, USUAL_OUTPUT } from './site-config.ts';
import { WorkspaceFiles } from './workspace-files.ts';

/** A finished site that an empty repository can start from. */
export interface Starter {
  name: string;
  repository: string;
  /** New sites get the newest release of it. A release that could break them has the next one. */
  major: number;
}

export const MDWEB: Starter = {
  name: '11ty-mdweb',
  repository: 'https://github.com/geekitycom/11ty-mdweb',
  major: 1,
};

const SETTINGS = 'content/_data/site.json' as FilePath;
/** What releases the starter itself. A site has no use for it. */
const RELEASE_FILES = ['.github', 'CHANGELOG.md'];
const CONFIG = {
  build: 'npm run build',
  output: USUAL_OUTPUT,
  settings: SETTINGS,
  media: { folder: 'content/uploads', address: '/uploads/' },
  collections: {
    posts: { type: 'posts', folder: 'content/posts' },
    pages: { type: 'pages', folder: 'content/pages' },
    wiki: { type: 'wiki', folder: 'content/wiki' },
  },
};

/** Tells SiteWomp how to build 11ty-mdweb, and tells 11ty-mdweb where the site is. */
export async function configureStarter(root: string, address: string): Promise<void> {
  for (const path of RELEASE_FILES) await rm(join(root, path), { recursive: true, force: true });
  const files = new WorkspaceFiles(root);
  await files.write(CONFIG_FILE as FilePath, asJson(CONFIG));
  const { text = '{}' } = await files.read(SETTINGS);
  const settings = JSON.parse(text) as object;
  await files.write(SETTINGS, asJson({ ...settings, url: new URL(address).origin }));
}

const asJson = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
