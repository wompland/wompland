import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { AppLab } from './app-lab.ts';

let lab: AppLab;

beforeEach(() => {
  lab = new AppLab();
});

const ask = (scope = 'readerwomp.list-uses.read') =>
  lab.app.request('/shared/list-uses', { headers: { authorization: `Bearer ${scope} for ada` } });
const uses = async () => await (await ask()).json();

describe('the list a person reads', () => {
  it('is told by its id from when it is linked until it is unlinked', async () => {
    assert.deepEqual(await uses(), { uses: [] });
    lab.connect('ada');
    lab.opmlWomp.lists.ada = [{ id: 'blogs', title: 'Blogs' }];
    await lab.submit('/setup/list', { list: 'blogs' });
    assert.deepEqual(await uses(), {
      uses: [{ url: 'https://reader.example/', list: { id: 'blogs' } }],
    });
    await lab.submit('/settings/unlink');
    assert.deepEqual(await uses(), { uses: [] });
  });

  it('is told only to a womp that may ask', async () => {
    assert.equal((await ask('riverwomp.list-uses.read')).status, 403);
    assert.equal((await lab.app.request('/shared/list-uses')).status, 401);
  });
});
