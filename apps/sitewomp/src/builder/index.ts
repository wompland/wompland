import { serve } from '@hono/node-server';
import { log } from '@wompland/telemetry';

import { loadBuilderConfig } from '../config.ts';
import { builderApp } from './app.ts';
import { buildSite } from './build-site.ts';
import { IsolatedBuilds } from './isolated-builds.ts';
import { refuseOwn } from './own-address.ts';
import { endGroup } from './run-command.ts';

/** Runs in a container of its own, with no secrets, because it runs the code of sites. */
const { port, workspaceDir, isAlone } = loadBuilderConfig();
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
const isolated = isAlone ? await IsolatedBuilds.open(workspaceDir) : undefined;
const app = builderApp((order) =>
  isolated === undefined
    ? buildSite(order, { workspaceDir, end: endGroup })
    : isolated.build(order),
);
// The code of a site could otherwise ask for a build of its own in the folder of another site.
const fetch = isAlone ? refuseOwn(app.fetch) : app.fetch;
// Only IPv4, which is what refuseOwn knows.
serve({ fetch, port, hostname: '0.0.0.0' }, () =>
  log.info(`The builder of SiteWomp listens on ${port}`),
);
