import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, it } from 'node:test';

import { Operator } from './operator.ts';

const folder = mkdtempSync(join(tmpdir(), 'sitewomp-'));
const ada = await Operator.start();
after(async () => {
  await ada.stop();
  rmSync(folder, { recursive: true, force: true });
});

it('SiteWomp signs in with AuthWomp and adds a site, with no other womp', async () => {
  const { address } = await ada.add('sitewomp', {
    SITEWOMP_DATA: join(folder, 'data'),
    SITEWOMP_WORKSPACE: join(folder, 'workspace'),
    SITES_URL: 'http://sites.test',
    BUILDER_URL: 'http://127.0.0.1:9',
  });
  const home = await ada.browser.open(address);
  assert.match(home.body, /You have no sites yet/);
  const repository = 'https://github.com/ada/blog';
  const site = await ada.browser.submit(`${address}/new`, { name: 'blog', repository });
  assert.equal(site.url.pathname, '/sites/blog');
  assert.match(site.body, /ssh-ed25519 \S+ sitewomp blog/);
  const metadata = `${address}/.well-known/oauth-protected-resource/mcp`;
  const refusal = await fetch(`${address}/mcp`, { method: 'POST' });
  assert.equal(refusal.status, 401);
  assert.ok(refusal.headers.get('www-authenticate')?.includes(`resource_metadata="${metadata}"`));
  const { resource } = (await (await fetch(metadata)).json()) as { resource: string };
  assert.equal(resource, `${address}/mcp`);
  assert.doesNotMatch(site.body, /(Opml|River|Reader|Tube)Womp/);
});
