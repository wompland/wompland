import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { after, describe, it } from 'node:test';

import { builderApp } from '../src/builder/app.ts';
import type { BuildOrder } from '../src/builder/build-order.ts';
import { buildSite } from '../src/builder/build-site.ts';
import { remoteBuilder } from '../src/builder/builder.ts';
import { refuseOwn } from '../src/builder/own-address.ts';
import { LogTail } from '../src/builder/log-tail.ts';
import { endGroup, runCommand } from '../src/builder/run-command.ts';
import { BLOG, SITE_FILES, writeFiles } from './lab.ts';

const ORDER: BuildOrder = { site: BLOG, build: 'npm run build', output: '_site' };

describe('a command', () => {
  it('is stopped with everything it started when it takes too long', async () => {
    const log = new LogTail();
    const command = { line: 'sleep 20 & sleep 20', folder: tmpdir(), timeoutMs: 200 };
    const from = Date.now();
    assert.equal(await runCommand(command, log, endGroup), false);
    assert.ok(Date.now() - from < 10_000);
    assert.match(log.toString(), /took longer than 0\.2 seconds/);
  });
});

describe('the packages of a site', () => {
  it('are installed again only when they changed', async () => {
    const workspaceDir = mkdtempSync(join(tmpdir(), 'sitewomp-'));
    const write = (files: Record<string, string>) => writeFiles(join(workspaceDir, BLOG), files);
    const installs = async () =>
      (await buildSite(ORDER, { workspaceDir, end: endGroup })).log.includes('$ npm ci');
    write(SITE_FILES);
    assert.equal(await installs(), true);
    assert.equal(await installs(), false);
    write({ 'package-lock.json': `${SITE_FILES['package-lock.json']}\n` });
    assert.equal(await installs(), true);
  });

  it('bring the lockfile up to date when package.json changed without it', async () => {
    const workspaceDir = mkdtempSync(join(tmpdir(), 'sitewomp-'));
    const folder = join(workspaceDir, BLOG);
    const manifest = JSON.parse(SITE_FILES['package.json']) as object;
    writeFiles(folder, {
      ...SITE_FILES,
      'local/package.json': '{"name":"local","version":"1.0.0"}',
      'package.json': JSON.stringify({ ...manifest, dependencies: { local: 'file:local' } }),
    });
    const build = () => buildSite(ORDER, { workspaceDir, end: endGroup });
    const first = await build();
    assert.equal(first.works, true, first.log);
    assert.match(readFileSync(join(folder, 'package-lock.json'), 'utf8'), /"local"/);
    assert.doesNotMatch((await build()).log, /npm (ci|install)/);
  });

  describe('with an npm that fails', () => {
    const { PATH = '' } = process.env;
    after(() => (process.env.PATH = PATH));

    /** Builds with an npm whose `npm ci` runs `script`. */
    async function buildWith(script: string) {
      const folder = mkdtempSync(join(tmpdir(), 'sitewomp-'));
      writeFiles(folder, { ...prefixed(SITE_FILES), 'bin/npm': fakeNpm(script) });
      chmodSync(join(folder, 'bin/npm'), 0o755);
      process.env.PATH = `${join(folder, 'bin')}:${PATH}`;
      return buildSite(ORDER, { workspaceDir: folder, end: endGroup });
    }
    const prefixed = (files: Record<string, string>) =>
      Object.fromEntries(Object.entries(files).map(([path, text]) => [`${BLOG}/${path}`, text]));
    const fakeNpm = (script: string) => `#!/bin/sh\nif [ "$1" = ci ]; then ${script}; exit 1; fi\n`;

    it('are installed also when it has much to say about the lockfile', async () => {
      const result = await buildWith("echo 'npm error code EUSAGE'; seq 1 20000");
      assert.equal(result.works, true, result.log);
      assert.match(result.log, /\$ npm install/);
    });

    it('are not tried again when something else is wrong', async () => {
      const result = await buildWith("echo 'npm error code E404'");
      assert.equal(result.works, false);
      assert.match(result.log, /E404/);
      assert.doesNotMatch(result.log, /\$ npm install/);
    });
  });
});

describe('a builder', () => {
  const servers: Server[] = [];
  after(() => servers.forEach((server) => server.close()));

  /** Cuts off the first `lost` builds, as a restart does, and answers the ones after. */
  function listen(lost: number, port = 0): Promise<number> {
    let builds = 0;
    const server = createServer((request, response) => {
      if (++builds <= lost) request.socket.destroy();
      else response.end(JSON.stringify({ works: true, log: `build ${builds}` }));
    });
    servers.push(server);
    return new Promise((resolve) => {
      server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    });
  }

  it('is waited for while it is not there', async () => {
    const port = await listen(0);
    servers.pop()?.close();
    const result = remoteBuilder(`http://127.0.0.1:${port}`).build(ORDER);
    setTimeout(() => void listen(0, port), 700);
    assert.equal((await result).works, true);
  });

  it('gets a build again that its restart cut off', async () => {
    const port = await listen(1);
    const result = await remoteBuilder(`http://127.0.0.1:${port}`).build(ORDER);
    assert.equal(result.log, 'build 2');
  });

  it('says when it is idle, also when it runs a build that nobody waits for', async () => {
    const workspaceDir = mkdtempSync(join(tmpdir(), 'sitewomp-'));
    const done = join(workspaceDir, BLOG, 'done');
    writeFiles(join(workspaceDir, BLOG), SITE_FILES);
    const app = builderApp((order) => buildSite(order, { workspaceDir, end: endGroup }));
    const body = JSON.stringify({ ...ORDER, build: 'sleep 0.5; touch done' });
    void app.request('/builds', { method: 'POST', body });
    await delay(50);
    assert.equal(await (await app.request('/idle')).text(), 'ok');
    assert.equal(existsSync(done), true);
  });

  it('is not taken for idle while it is not there, because it may have to give back a site', async () => {
    const port = await listen(0);
    servers.pop()?.close();
    let isIdle = false;
    const idle = remoteBuilder(`http://127.0.0.1:${port}`)
      .idle()
      .then(() => (isIdle = true));
    await delay(200);
    assert.equal(isIdle, false);
    await listen(0, port);
    await idle;
  });

  it('does not get a build for ever that stops it each time', async () => {
    const port = await listen(100);
    const result = remoteBuilder(`http://127.0.0.1:${port}`).build(ORDER);
    await assert.rejects(result, /stopped 3 times during this build/);
  });
});

describe('a builder in a container of its own', () => {
  it('refuses the builds that it runs', async () => {
    const app = builderApp(() => Promise.reject(new Error('It built')));
    const server = await new Promise<Server>((resolve) => {
      const started = serve({ fetch: refuseOwn(app.fetch), port: 0, hostname: '0.0.0.0' }, () =>
        resolve(started as Server),
      );
    });
    const { port } = server.address() as AddressInfo;
    const own = Object.values(networkInterfaces()).flatMap((all) => all ?? []);
    const addresses = own.filter(({ family }) => family === 'IPv4').map(({ address }) => address);
    for (const address of ['127.0.0.1', ...addresses]) {
      assert.equal((await fetch(`http://${address}:${port}/idle`)).status, 403, address);
    }
    server.close();
  });
});
