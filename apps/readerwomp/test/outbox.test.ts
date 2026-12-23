import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import { Outbox, SignedOut, type Mark } from '../src/client/reader/outbox.ts';

let kept: Map<string, string>;
/** What ReaderWomp got, in order. */
let sent: Mark[][];
let answer: () => Promise<void>;
let shown: [waiting: number, trouble: string | undefined][];

const newOutbox = () =>
  new Outbox({
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => kept.set(key, value),
    },
    send: async (marks) => {
      await answer();
      sent.push(marks);
    },
    onChange: (...change) => shown.push(change),
  });

const read = (post: number, is = true): Mark => ({ post, what: 'read', is });
const settled = () => new Promise((resolve) => setImmediate(resolve));
const refuse = (error = new Error('no network')) => {
  answer = () => Promise.reject(error);
};
const accept = () => {
  answer = () => Promise.resolve();
};

beforeEach(() => {
  kept = new Map();
  sent = [];
  shown = [];
  accept();
});

describe('what a person does to posts', () => {
  it('is sent at once, and nothing waits after that', async () => {
    const outbox = newOutbox();
    outbox.add(read(1));
    await settled();
    assert.deepEqual(sent, [[read(1)]]);
    assert.deepEqual(outbox.waiting(), []);
    assert.deepEqual(shown.at(-1), [0, undefined]);
  });

  it('is sent after a failure without anyone doing anything', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const outbox = newOutbox();
    refuse();
    outbox.add(read(1));
    await settled();
    assert.deepEqual(shown.at(-1), [1, 'unreachable']);
    accept();
    mock.timers.tick(2000);
    await settled();
    mock.timers.reset();
    assert.deepEqual(sent, [[read(1)]]);
  });

  it('is sent by the next page when this one was closed', async () => {
    refuse(new SignedOut());
    mock.timers.enable({ apis: ['setTimeout'] });
    newOutbox().add(read(1));
    await settled();
    mock.timers.reset();
    assert.deepEqual(shown.at(-1), [1, 'signed-out']);
    accept();
    await newOutbox().send();
    assert.deepEqual(sent, [[read(1)]]);
  });

  it('ends as the person left it when they change it while it is sent', async () => {
    let arrive = () => {};
    answer = () => new Promise((resolve) => (arrive = resolve));
    const outbox = newOutbox();
    outbox.add(read(1));
    outbox.add(read(1, false));
    arrive();
    await settled();
    arrive();
    await settled();
    assert.deepEqual(sent, [[read(1)], [read(1, false)]]);
    assert.deepEqual(outbox.waiting(), []);
  });
});
