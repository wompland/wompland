import type { Problem } from '../problems.ts';
import { oneLine } from '../subscription.ts';

type Failing = Extract<Problem, { kind: 'failing' }>;

const MAX_ERROR_LENGTH = 200;

/** RiverWomp's errors in plain words. The first that matches is used. */
const PLAIN_WORDS: [RegExp, string | Record<Problem['readAs'], string>][] = [
  [/^HTTP 404$/, 'Page not found'],
  [/^HTTP 40[13]$/, 'The site refuses access'],
  [/^HTTP 429$/, 'The site says it is asked too often'],
  [/^HTTP 5\d\d$/, 'The site has a server error'],
  [/timeout|timed ?out/i, 'The site takes too long to answer'],
  [/^(ENOTFOUND|EAI_AGAIN)$/, 'The site cannot be found'],
  [/^(ECONN|EHOST|ENET|UND_ERR_SOCKET)/, 'The site cannot be reached'],
  [/CERT|ERR_TLS|ERR_SSL/, 'The site’s security certificate is not valid'],
  [/^Got an HTML page/, { feed: 'A web page, not a feed', list: 'A web page, not an OPML list' }],
  [/^(Unparseable feed|Not OPML)/, { feed: 'Not a feed', list: 'Not an OPML list' }],
];

/** "Page not found, failing for 6 days". */
export function failingText(problem: Failing, now: Date): string {
  const { since, failures } = problem;
  const extent = since === null ? `on the last ${failures} checks` : `for ${duration(since, now)}`;
  return `${reason(problem)}, failing ${extent}`;
}

export function goneText(since: Date | null, now: Date): string {
  return since === null
    ? 'Removed for good by its site'
    : `Removed for good by its site, gone for ${duration(since, now)}`;
}

function reason({ error, readAs }: Failing): string {
  const words = PLAIN_WORDS.find(([pattern]) => pattern.test(error))?.[1];
  if (words === undefined) return oneLine(error, MAX_ERROR_LENGTH) || 'It cannot be read';
  return typeof words === 'string' ? words : words[readAs];
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** "6 days", in whole days or hours. */
function duration(since: Date, now: Date): string {
  const elapsed = now.getTime() - since.getTime();
  if (elapsed < HOUR) return 'less than an hour';
  return elapsed < DAY
    ? count(Math.floor(elapsed / HOUR), 'hour')
    : count(Math.floor(elapsed / DAY), 'day');
}

const count = (number: number, unit: string) =>
  number === 1 ? `1 ${unit}` : `${number.toLocaleString('en-US')} ${unit}s`;
