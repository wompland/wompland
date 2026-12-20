import { isIP } from 'node:net';
import { log } from '@wompland/telemetry';
import { z } from 'zod';

const SERVER = 'https://rpc.rsscloud.io';

/** The server fetches the document before it answers, and gives that 4 seconds. */
const PING_TIMEOUT_MS = 10_000;

/** The rssCloud server that tells readers when a document one womp publishes has changed. */
export interface RssCloud {
  /** Where readers ask to be told, which a document names in its `source:cloud`. */
  pleaseNotifyUrl: string;
  /** The `Link` header that tells WebSub readers of the document at `path` to ask the same server. */
  linkHeader(path: string): string;
  /**
   * Says that the document at `path` has changed, without waiting for the server. A
   * failure is only logged, since readers still find the change when they next poll.
   */
  announceChange(path: string): void;
}

export interface Publisher {
  /** The womp's own origin, which its documents' paths are under. */
  appUrl: string;
  userAgent: string;
}

/** None when the womp has no address the internet can reach, as in development. */
export function rssCloudFor(appUrl: string | undefined, userAgent: string): RssCloud | undefined {
  if (appUrl === undefined || !isPublicHost(new URL(appUrl).hostname)) return undefined;
  return rssCloudAt(SERVER, { appUrl, userAgent });
}

export function rssCloudAt(server: string, { appUrl, userAgent }: Publisher): RssCloud {
  const addressOf = (path: string) => new URL(path, appUrl).href;
  return {
    pleaseNotifyUrl: `${server}/pleaseNotify`,
    linkHeader: (path) => `<${server}/websub>; rel="hub", <${addressOf(path)}>; rel="self"`,
    announceChange: (path) => {
      ping(`${server}/ping`, addressOf(path), userAgent).catch((error: unknown) =>
        log.warn(`rssCloud ping failed: ${reasonFor(error)}`),
      );
    },
  };
}

/** A name without a dot, such as `localhost`, is only known on its own network. */
function isPublicHost(hostname: string): boolean {
  return hostname.includes('.') && isIP(hostname) === 0;
}

/** The server answers 200 even when it refuses, and says so in the body. */
const replySchema = z.object({ success: z.boolean(), msg: z.string() });

async function ping(endpoint: string, url: string, userAgent: string): Promise<void> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { accept: 'application/json', 'user-agent': userAgent },
    body: new URLSearchParams({ url }),
    signal: AbortSignal.timeout(PING_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { success, msg } = replySchema.parse(await response.json());
  if (!success) throw new Error(msg);
}

/** `fetch` hides why it failed in the cause of its error. */
function reasonFor(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? error.cause.message : error.message;
}
