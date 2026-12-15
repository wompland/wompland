import robotsParser from 'robots-parser';
import { rootCause } from '../core/errors.ts';

/** The name TubeWomp answers to in a robots.txt `User-agent` line. */
export const ROBOTS_TOKEN = 'TubeWomp';

const KEEP_MS = 24 * 60 * 60_000;
/** RFC 9309 lets a crawler stop reading robots.txt after 500 KiB. */
const MAX_BYTES = 500 * 1024;

type Robot = ReturnType<typeof robotsParser>;

/** What one origin's robots.txt says, or why it could not be read. */
type RobotsTxt = { kind: 'read'; robot: Robot } | { kind: 'unreachable'; reason: string };

/** What robots.txt asks of a URL it lets TubeWomp fetch. */
export interface CrawlPermit {
  /** The time the site asks for between requests, or undefined when it asks for none. */
  crawlDelayMs: number | undefined;
}

/**
 * Reads each origin's robots.txt through `fetch` and keeps what it read for a
 * day. `permit` throws when robots.txt disallows the URL, or when it could not
 * be read: RFC 9309 treats a site that fails to answer as disallowing everything.
 */
export function robotsTxt(fetch: typeof globalThis.fetch): {
  permit(url: URL): Promise<CrawlPermit>;
} {
  const kept = new Map<string, { robotsTxt: Promise<RobotsTxt>; expiresAt: number }>();

  function robotsTxtOf(origin: string): Promise<RobotsTxt> {
    const entry = kept.get(origin);
    if (entry !== undefined && entry.expiresAt > Date.now()) return entry.robotsTxt;
    const fresh = { robotsTxt: readRobotsTxt(fetch, origin), expiresAt: Date.now() + KEEP_MS };
    kept.set(origin, fresh);
    // An unreachable robots.txt is asked for again next time, not kept.
    void fresh.robotsTxt.then(({ kind }) => {
      if (kind === 'unreachable' && kept.get(origin) === fresh) kept.delete(origin);
    });
    return fresh.robotsTxt;
  }

  return {
    async permit(url) {
      const found = await robotsTxtOf(url.origin);
      const path = url.pathname + url.search;
      if (found.kind === 'unreachable') {
        throw new Error(
          `robots.txt at ${url.origin} could not be read (${found.reason}), so ${ROBOTS_TOKEN} is not fetching ${path}`,
        );
      }
      if (found.robot.isAllowed(url.href, ROBOTS_TOKEN) !== true) {
        throw new Error(`robots.txt at ${url.origin} disallows ${ROBOTS_TOKEN} from ${path}`);
      }
      return { crawlDelayMs: crawlDelayMs(found.robot) };
    },
  };
}

/** RFC 9309: a 4xx other than 429 means there are no rules; 429, 5xx and network errors mean the site is unreachable. */
async function readRobotsTxt(fetch: typeof globalThis.fetch, origin: string): Promise<RobotsTxt> {
  const url = `${origin}/robots.txt`;
  try {
    // Kept here for a day, so the HTTP cache need not keep it too.
    const response = await fetch(url, { cache: 'no-store' });
    if (response.ok) return { kind: 'read', robot: robotsParser(url, await readText(response)) };
    await response.body?.cancel();
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      return { kind: 'read', robot: robotsParser(url, '') };
    }
    return { kind: 'unreachable', reason: `HTTP ${response.status}` };
  } catch (error) {
    return { kind: 'unreachable', reason: rootCause(error) };
  }
}

/** Reads at most MAX_BYTES of the body, dropping the rest. */
async function readText(response: Response): Promise<string> {
  if (response.body === null) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= MAX_BYTES) break;
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

function crawlDelayMs(robot: Robot): number | undefined {
  const seconds = robot.getCrawlDelay(ROBOTS_TOKEN);
  return seconds !== undefined && seconds > 0 ? seconds * 1000 : undefined;
}
