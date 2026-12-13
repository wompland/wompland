import { describe, expect, it } from 'vitest';

import { KeyedLimiter } from '../src/poll/limiter.ts';

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe('KeyedLimiter', () => {
  it('never runs more than maxActive tasks, even when one starts as a slot frees', async () => {
    const limiter = new KeyedLimiter(1, () => {});
    let active = 0;
    let peak = 0;
    const tracked = (wait: Promise<void>) => async () => {
      active++;
      peak = Math.max(peak, active);
      await wait;
      active--;
    };
    const first = gate();
    void limiter.run('a', () => first.opened);
    const queued = limiter.run('b', tracked(Promise.resolve()));
    const late = first.opened.then(() => limiter.run('c', tracked(Promise.resolve())));
    first.open();
    await Promise.all([queued, late]);
    expect(peak).toBe(1);
  });

  it('joins a task already running under the same key, then runs the key again', async () => {
    const limiter = new KeyedLimiter(2, () => {});
    let runs = 0;
    const first = gate();
    const running = limiter.run('a', async () => {
      runs++;
      await first.opened;
    });
    expect(limiter.run('a', async () => void runs++)).toBe(running);
    first.open();
    await running;
    await limiter.run('a', async () => void runs++);
    expect(runs).toBe(2);
  });

  it('drops queued tasks on close and drains only the running one', async () => {
    const limiter = new KeyedLimiter(1, () => {});
    const started: string[] = [];
    const first = gate();
    void limiter.run('a', async () => {
      started.push('a');
      await first.opened;
    });
    void limiter.run('b', async () => void started.push('b'));
    limiter.close();
    void limiter.run('c', async () => void started.push('c'));
    first.open();
    await limiter.drain();
    expect(started).toEqual(['a']);
  });
});
