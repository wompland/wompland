import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { PinPage } from '../src/db/pins.ts';
import type { TagCount } from '../src/db/tags.ts';
import type { Pin } from '../src/pin.ts';
import { Lab, type Agent, type Person } from './lab.ts';

const READ = 'pinwomp.pins.read';
const WRITE = 'pinwomp.pins.write';

let lab: Lab;
let ada: Person;
let agent: Agent;

beforeEach(async () => {
  lab = new Lab();
  ada = lab.person('ada');
  agent = await lab.agent('ada', [READ, WRITE]);
});
afterEach(() => lab.stop());

const create = (slug: string, fields = {}) =>
  agent.ask<Pin>('create_pin', { url: `https://example.com/${slug}`, title: slug, ...fields });

describe('an agent', () => {
  it('gets only the tools that the person allowed', async () => {
    const reading = ['list_pins', 'get_pin', 'list_tags'];
    const writing = ['create_pin', 'update_pin', 'delete_pin', 'merge_tags', 'delete_tag'];
    assert.deepEqual(await agent.tools(), [...reading, ...writing]);
    assert.deepEqual(await (await lab.agent('ada', [READ])).tools(), reading);
    assert.deepEqual(await (await lab.agent('ada', [WRITE])).tools(), writing);
  });

  it('gets nothing without a token', async () => {
    assert.equal((await lab.visit('/mcp', { method: 'POST' })).status, 401);
  });

  it('saves, finds, changes and deletes pins', async () => {
    const pin = await create('one', { tags: ['Web'], readLater: true });
    await create('two');
    assert.deepEqual(await ada.titles(), ['two', 'one']);
    const found = await agent.ask<PinPage>('list_pins', { tag: 'WEB', show: 'unread' });
    assert.deepEqual(found, { pins: [pin], total: 1, page: 1, pageCount: 1 });
    const changed = await agent.ask<Pin>('update_pin', { id: pin.id, title: 'Uno' });
    assert.deepEqual([changed.title, changed.tags, changed.readLater], ['Uno', ['web'], true]);
    assert.deepEqual(await agent.ask('get_pin', { id: pin.id }), changed);
    await agent.use('delete_pin', { id: pin.id });
    assert.deepEqual(await ada.titles(), ['two']);
  });

  it('hears what is wrong', async () => {
    const { id } = await create('one');
    const again = { url: 'https://example.com/one', title: 'Again' };
    assert.match(await agent.use('create_pin', again), new RegExp(`saved already, as pin ${id}`));
    assert.match(
      await agent.use('create_pin', { url: 'ftp://a', title: '' }),
      /web address.*title/,
    );
    assert.match(await agent.use('get_pin', { id: 'nope' }), /no pin nope/);
    assert.match(await agent.use('delete_tag', { tag: 'nope' }), /No pin has the tag “nope”/);
  });

  it('merges and deletes tags', async () => {
    await create('one', { tags: ['js', 'old'] });
    await agent.use('merge_tags', { sources: ['js'], target: 'javascript' });
    await agent.use('delete_tag', { tag: 'old' });
    assert.deepEqual(await agent.ask<TagCount[]>('list_tags'), [{ tag: 'javascript', pins: 1 }]);
  });

  it('never sees or changes a private pin', async () => {
    await ada.save('diary', { tags: 'hidden', isPrivate: 'on' });
    await create('one', { tags: ['hidden'] });
    const id = await ada.idOf('diary', '/private');
    assert.equal((await agent.ask<PinPage>('list_pins')).total, 1);
    assert.deepEqual(await agent.ask('list_tags'), [{ tag: 'hidden', pins: 1 }]);
    for (const tool of ['get_pin', 'update_pin', 'delete_pin']) {
      assert.match(await agent.use(tool, { id, title: 'x' }), /There is no pin/);
    }
    const known = await agent.use('create_pin', { url: 'https://example.com/diary', title: 'x' });
    assert.doesNotMatch(known, new RegExp(id));
    await agent.use('merge_tags', { sources: ['hidden'], target: 'shown' });
    assert.deepEqual(await ada.titles('/private?tag=hidden'), ['diary']);
  });

  it('has nothing of other people', async () => {
    const { id } = await create('one');
    const eves = await lab.agent('eve', [READ, WRITE]);
    assert.equal((await eves.ask<PinPage>('list_pins')).total, 0);
    assert.match(await eves.use('delete_pin', { id }), /There is no pin/);
  });
});
