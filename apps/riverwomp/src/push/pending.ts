import { HOUR } from '../time.ts';

/** Hubs verify within seconds. An hour allows for a slow one. */
const PENDING_MS = HOUR;

/**
 * The requests River has sent and a cloud server or hub may still verify. Kept in memory:
 * a restart forgets them, the late verification is refused, and the registrar asks again.
 */
export class PendingVerifications {
  private readonly startedAt = new Map<string, number>();

  start(resourceUrl: string, now: Date): void {
    this.startedAt.set(resourceUrl, now.getTime());
  }

  clear(resourceUrl: string): void {
    this.startedAt.delete(resourceUrl);
  }

  has(resourceUrl: string, now: Date): boolean {
    const startedAt = this.startedAt.get(resourceUrl);
    return startedAt !== undefined && now.getTime() - startedAt < PENDING_MS;
  }
}
