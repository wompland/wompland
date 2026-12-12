/** One line about what a run did. */
export interface RunLogLine {
  /** Grows with every line, whatever pipe it is for, also across restarts. */
  seq: number;
  /** When it happened, as an ISO 8601 time. */
  at: string;
  text: string;
}

/** A long run writes more than anyone scrolls through, so each pipe keeps only its newest lines. */
const MAX_LINES = 1000;

/** Starting from the clock keeps numbers growing across restarts, so readers do not miss lines. */
let lastSeq = Date.now();

/** What a pipe's newest run did, line by line. Kept in memory only. */
export class RunLog {
  readonly #lines: RunLogLine[] = [];

  add(text: string): void {
    lastSeq += 1;
    this.#lines.push({ seq: lastSeq, at: new Date().toISOString(), text });
    if (this.#lines.length > MAX_LINES) this.#lines.shift();
  }

  /** The lines after line number `seq`, oldest first. */
  after(seq: number): RunLogLine[] {
    return this.#lines.filter((line) => line.seq > seq);
  }
}
