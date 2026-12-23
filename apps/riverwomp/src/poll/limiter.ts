/**
 * Runs keyed tasks with a concurrency cap. A task whose key is already running is
 * not started again: callers share the running promise. That is how a push
 * notification and the timer asking for the same document share one fetch.
 */
export class KeyedLimiter {
  private readonly running = new Map<string, Promise<void>>();
  /** Each waiter is told whether it got a slot (true) or the limiter closed (false). */
  private readonly waiting: ((granted: boolean) => void)[] = [];
  private readonly maxActive: number;
  private readonly onError: (key: string, err: unknown) => void;
  private active = 0;
  private closed = false;

  constructor(maxActive: number, onError: (key: string, err: unknown) => void) {
    this.maxActive = maxActive;
    this.onError = onError;
  }

  isRunning(key: string): boolean {
    return this.running.has(key);
  }

  /** Resolves when the task running now, if there is one, has ended. */
  settled(key: string): Promise<void> {
    return this.running.get(key) ?? Promise.resolve();
  }

  run(key: string, task: () => Promise<void>): Promise<void> {
    const existing = this.running.get(key);
    if (existing) return existing;
    if (this.closed) return Promise.resolve();
    const promise = this.withSlot(task)
      .catch((err: unknown) => this.onError(key, err))
      .finally(() => this.running.delete(key));
    this.running.set(key, promise);
    return promise;
  }

  /** Starts nothing more: queued tasks are dropped, and later runs do nothing. */
  close(): void {
    this.closed = true;
    for (const waiter of this.waiting.splice(0)) waiter(false);
  }

  async drain(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running.values()]);
  }

  private async withSlot(task: () => Promise<void>): Promise<void> {
    if (!(await this.acquire())) return;
    try {
      await task();
    } finally {
      this.release();
    }
  }

  private acquire(): boolean | Promise<boolean> {
    if (this.closed) return false;
    if (this.active < this.maxActive) {
      this.active++;
      return true;
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Hands the slot straight to the next waiter, so no new task can take it first. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next(true);
    else this.active--;
  }
}
