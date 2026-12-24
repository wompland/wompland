import { serve } from '@hono/node-server';
import { log } from '@wompland/telemetry';

import { loadBuilderConfig } from '../config.ts';
import { builderApp } from './app.ts';
import { endEverythingElse, endGroup } from './run-command.ts';

/** Runs in a container of its own, with no secrets, because it runs the code of sites. */
const { port, workspaceDir, isAlone } = loadBuilderConfig();
const app = builderApp({ workspaceDir, end: isAlone ? endEverythingElse : endGroup });
serve({ fetch: app.fetch, port }, () => log.info(`The builder of SiteWomp listens on ${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
