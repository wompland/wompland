/** What a person did to a post: `is` says whether it is now read, or starred. */
export interface Mark {
  post: number;
  what: 'read' | 'starred';
  is: boolean;
}

/** Why the last try did not work. */
export type Trouble = 'unreachable' | 'signed-out';

export class SignedOut extends Error {}

export interface OutboxDeps {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  /** Fails unless ReaderWomp has the marks. */
  send: (marks: Mark[]) => Promise<void>;
  onChange: (waiting: number, trouble: Trouble | undefined) => void;
}

const KEY = 'readerwomp.outbox';
const MARKS_AT_ONCE = 200;
const LONGEST_WAIT_MS = 60_000;

/**
 * Keeps what a person did until ReaderWomp has it, also when the page is closed in between. Only
 * the last state of each post is kept, and sending it twice changes nothing.
 */
export class Outbox {
  readonly #deps: OutboxDeps;
  /** How many marks were added since the page was loaded. */
  added = 0;
  #isSending = false;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: OutboxDeps) {
    this.#deps = deps;
  }

  /** In the order they were made. */
  waiting(): Mark[] {
    // Read each time, because another tab uses the same storage.
    return JSON.parse(this.#deps.storage.getItem(KEY) ?? '[]') as Mark[];
  }

  add(mark: Mark): void {
    this.added++;
    this.#store([...this.waiting().filter((other) => !isAboutTheSame(other, mark)), mark]);
    void this.send();
  }

  /** Sends what waits, and tries again later when that fails. */
  async send(): Promise<void> {
    if (this.#isSending) return;
    this.#isSending = true;
    clearTimeout(this.#timer);
    let trouble: Trouble | undefined;
    try {
      for (let marks = this.#next(); marks.length > 0; marks = this.#next()) {
        this.#deps.onChange(this.waiting().length, this.#failures > 0 ? 'unreachable' : undefined);
        await this.#deps.send(marks);
        this.#failures = 0;
        this.#store(this.waiting().filter((mark) => !marks.some((sent) => isSame(sent, mark))));
      }
    } catch (error) {
      trouble = error instanceof SignedOut ? 'signed-out' : 'unreachable';
      this.#failures++;
      const wait = Math.min(1000 * 2 ** this.#failures, LONGEST_WAIT_MS);
      this.#timer = setTimeout(() => void this.send(), wait);
    } finally {
      this.#isSending = false;
    }
    this.#deps.onChange(this.waiting().length, trouble);
  }

  #next(): Mark[] {
    return this.waiting().slice(0, MARKS_AT_ONCE);
  }

  #store(marks: Mark[]): void {
    this.#deps.storage.setItem(KEY, JSON.stringify(marks));
  }
}

const isAboutTheSame = (a: Mark, b: Mark) => a.post === b.post && a.what === b.what;
const isSame = (a: Mark, b: Mark) => isAboutTheSame(a, b) && a.is === b.is;
