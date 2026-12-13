import { XMLParser } from 'fast-xml-parser';

import { HOUR } from '../time.ts';
import type { Subscription } from '../types.ts';
import type { Outcome } from './context.ts';
import type { PostForm } from './http.ts';

export const RSSCLOUD_PATH = '/rsscloud';

/**
 * Cloud servers keep a registration for 25 hours and ask to be renewed every 24. The
 * renewal check runs every few minutes, so the hour left over is a real buffer.
 */
export const RSSCLOUD_RENEW_MS = 24 * HOUR;
export const RSSCLOUD_LEASE_MS = 25 * HOUR;

const UNRECOGNISED = 'Unrecognised pleaseNotify response';
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' });

/**
 * The callback as pleaseNotify wants it: split into domain, port and path. Naming
 * `domain` makes the server confirm with a challenge GET instead of a test POST.
 * Servers pick https from port 443, so any other https port needs `https-post`.
 */
export function callbackParams(publicUrl: string): Record<string, string> {
  const { protocol, hostname, port } = new URL(publicUrl);
  const secure = protocol === 'https:';
  const effectivePort = port || (secure ? '443' : '80');
  return {
    notifyProcedure: '',
    domain: hostname,
    port: effectivePort,
    path: RSSCLOUD_PATH,
    protocol: secure && effectivePort !== '443' ? 'https-post' : 'http-post',
  };
}

/** Reads `<notifyResult success="true|false" msg="..."/>`. The HTTP status is 200 either way. */
export function parseNotifyResult(body: string): Outcome {
  try {
    const parsed = xml.parse(body) as { notifyResult?: Record<string, string> };
    const result = parsed.notifyResult;
    if (result?.success === 'true') return { ok: true, body };
    return { ok: false, error: result?.msg ?? UNRECOGNISED };
  } catch {
    return { ok: false, error: UNRECOGNISED };
  }
}

export class RssCloudClient {
  private readonly postForm: PostForm;
  private readonly callback: Record<string, string>;

  constructor(postForm: PostForm, publicUrl: string) {
    this.postForm = postForm;
    this.callback = callbackParams(publicUrl);
  }

  async register(sub: Subscription): Promise<Outcome> {
    const outcome = await this.postForm({
      url: sub.endpoint,
      form: { ...this.callback, url1: sub.resourceUrl },
      // rpc.rsscloud.io negotiates `application/xml` and answers 406 to `text/xml` alone.
      accept: 'application/xml, text/xml;q=0.9, */*;q=0.1',
    });
    return outcome.ok ? parseNotifyResult(outcome.body) : outcome;
  }
}
