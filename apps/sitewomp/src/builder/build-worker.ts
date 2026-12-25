import { mkdir } from 'node:fs/promises';
import { text } from 'node:stream/consumers';

import { loadBuilderConfig } from '../config.ts';
import { buildOrderSchema } from './build-order.ts';
import { buildSite } from './build-site.ts';
import { endEverythingElse } from './run-command.ts';

/** Builds one site as the user that owns nothing but that site. src/builder/isolated-builds.ts starts it. */
const { workspaceDir } = loadBuilderConfig();
const order = buildOrderSchema.parse(JSON.parse(await text(process.stdin)));
if (process.env.HOME !== undefined) await mkdir(process.env.HOME, { recursive: true });
const result = await buildSite(order, { workspaceDir, end: endEverythingElse });
process.stdout.write(JSON.stringify(result));
