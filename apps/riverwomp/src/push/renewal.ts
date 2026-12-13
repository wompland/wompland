import { DAY, HOUR } from '../time.ts';
import type { Subscription } from '../types.ts';
import { RSSCLOUD_RENEW_MS } from './rsscloud.ts';

/** An attempt nobody confirmed is made again an hour later, however often it fails. */
const RETRY_MS = HOUR;

/** When a confirmed registration should be made again, ahead of its expiry. */
function renewAt(sub: Subscription, confirmed: number): number {
  if (sub.protocol === 'rsscloud' || !sub.expiresAt) return confirmed + RSSCLOUD_RENEW_MS;
  const expires = Date.parse(sub.expiresAt);
  // A hub may grant a lease of minutes, so the margin is never more than half of it.
  return expires - Math.min(DAY, (expires - confirmed) / 2);
}

function isWaitingToRetry(sub: Subscription, now: Date): boolean {
  if (!sub.lastAttemptAt) return false;
  const attempted = Date.parse(sub.lastAttemptAt);
  if (sub.whenConfirmed && Date.parse(sub.whenConfirmed) >= attempted) return false;
  return now.getTime() - attempted < RETRY_MS;
}

/** True when the registration was never confirmed, or should be renewed. */
export function isDue(sub: Subscription, now: Date): boolean {
  if (isWaitingToRetry(sub, now)) return false;
  if (!sub.whenConfirmed) return true;
  return now.getTime() >= renewAt(sub, Date.parse(sub.whenConfirmed));
}
