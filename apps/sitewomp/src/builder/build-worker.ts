import { mkdir } from 'node:fs/promises';
import { text } from 'node:stream/consumers';

import type { BuildOrder } from './build-order.ts';
import { buildSite } from './build-site.ts';
import { endEverythingElse } from './run-command.ts';

/** What the builder sends to the worker. The builder checked the order. */
export interface BuildJob {
  order: BuildOrder;
  workspaceDir: string;
}

/**
 * Builds one site as the user that owns nothing but that site. src/builder/isolated-builds.ts starts it.
 * It starts for each build, so it imports little: telemetry alone takes up to 0.8 s to load on web01.
 */
const { order, workspaceDir } = JSON.parse(await text(process.stdin)) as BuildJob;
if (process.env.HOME !== undefined) await mkdir(process.env.HOME, { recursive: true });
const result = await buildSite(order, { workspaceDir, end: endEverythingElse });
process.stdout.write(JSON.stringify(result));
