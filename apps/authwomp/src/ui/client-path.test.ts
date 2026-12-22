import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { ClientId } from '../core/ids.ts';
import { registerClient, createTestApp } from '../server/testing.ts';
import { appPage } from './client-documents.ts';

const ADDRESS = 'https://river.example';
const ID = `${ADDRESS}/auth/client.json` as ClientId;

it('links to an app whose id is an address, which a later AuthWomp may have added', async () => {
  const t = await createTestApp();
  const client = { ...registerClient(t, 'confidential'), id: ID };
  const user = t.store.accounts.create({ name: 'Ada', isAdmin: true });
  const page = String(
    await appPage({
      user,
      client,
      document: { clientId: ID, address: ADDRESS },
      review: undefined,
      groups: [],
    }),
  );
  const links = [...page.matchAll(/(?:href|action)="(\/admin\/clients\/[^"]*)"/g)];
  assert.ok(links.length > 0);
  for (const [, path = ''] of links) {
    assert.ok(path.startsWith(`/admin/clients/${encodeURIComponent(ID)}`), path);
  }
});
