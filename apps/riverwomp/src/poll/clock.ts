import type { IsoDate } from '../types.ts';

export class Clock {
  private readonly source: () => Date;

  constructor(source: () => Date = () => new Date()) {
    this.source = source;
  }

  nowMs(): number {
    return this.source().getTime();
  }

  /** Now, or `offsetMs` from now, as ISO 8601. */
  iso(offsetMs = 0): IsoDate {
    return new Date(this.nowMs() + offsetMs).toISOString();
  }
}
