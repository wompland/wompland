import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Subscription } from '../types.ts';
import type { Outcome } from './context.ts';
import type { PostForm } from './http.ts';

export const WEBSUB_PATH = '/websub';
export const WEBSUB_LEASE_SECONDS = 10 * 24 * 60 * 60;

/** The callback path segment for a feed. Reversible, so a callback needs no lookup table. */
function callbackId(feedUrl: string): string {
  return Buffer.from(feedUrl).toString('base64url');
}

export function feedUrlFromCallbackId(id: string): string {
  return Buffer.from(id, 'base64url').toString();
}

export function newSecret(): string {
  return randomBytes(32).toString('hex');
}

/** Only River and the hub it gave the callback to can know this. */
function callbackToken(sub: Subscription): string {
  return createHmac('sha256', sub.secret)
    .update(`websub-callback:${sub.resourceUrl}`)
    .digest('base64url');
}

export function isCallbackToken(sub: Subscription, token: string): boolean {
  const expected = Buffer.from(callbackToken(sub));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function callbackPath(sub: Subscription): string {
  return `${WEBSUB_PATH}/${callbackId(sub.resourceUrl)}/${callbackToken(sub)}`;
}

export class WebSubClient {
  private readonly postForm: PostForm;
  private readonly publicUrl: string;

  constructor(postForm: PostForm, publicUrl: string) {
    this.postForm = postForm;
    this.publicUrl = publicUrl;
  }

  /** A 2xx only means the hub took the request. Its verification GET confirms it. */
  subscribe(sub: Subscription): Promise<Outcome> {
    return this.send(sub, {
      'hub.mode': 'subscribe',
      'hub.secret': sub.secret,
      'hub.lease_seconds': String(WEBSUB_LEASE_SECONDS),
    });
  }

  unsubscribe(sub: Subscription): Promise<Outcome> {
    return this.send(sub, { 'hub.mode': 'unsubscribe' });
  }

  private send(sub: Subscription, params: Record<string, string>): Promise<Outcome> {
    const callback = `${this.publicUrl}${callbackPath(sub)}`;
    return this.postForm({
      url: sub.endpoint,
      // `hub.verify` is required by WebSub 0.3 hubs such as PuSHPress; 0.4 hubs ignore it.
      form: {
        ...params,
        'hub.topic': sub.topic,
        'hub.callback': callback,
        'hub.verify': 'async',
      },
      accept: '*/*',
    });
  }
}
