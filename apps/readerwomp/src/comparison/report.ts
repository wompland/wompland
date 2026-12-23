import type { FollowedFeed } from '../posts.ts';
import type { Comparison, ExtraReason, NormalReason } from './compare.ts';

/** What came of one feed. */
export type FeedResult = { feed: FollowedFeed } & (
  | { comparison: Comparison; host: string }
  /** Why the original could not be read. */
  | { unreadable: string }
);

type Compared = Extract<FeedResult, { comparison: Comparison }>;

const NORMAL: Record<NormalReason, string> = {
  'too-old': 'in the feed, but older than the 30 days RiverWomp keeps',
  'too-many': 'in the feed, but not among the 200 newest that RiverWomp reads',
  undated: 'in the feed without a date, so RiverWomp may have had them long ago',
  new: 'in the feed, and so new that they can be on their way: run this again in 6 hours',
  forgotten: 'in the feed, but read, and deleted in ReaderWomp after 30 days',
  'left-feed': 'in ReaderWomp, and gone from the feed because newer posts took their place',
  kept: 'in ReaderWomp, though neither the feed nor RiverWomp has them any more',
};

const EXTRA: Record<ExtraReason, string> = {
  twice: 'the feed gave this post another id, so it can be in ReaderWomp twice',
  withdrawn: 'the feed has older posts but not this one: its author may have taken it away',
};

export const hasDifferences = (results: FeedResult[]): boolean =>
  results.some((one) => isCompared(one) && differences(one) > 0);

/**
 * For the person who runs the script. It has titles and hosts but no whole address, because the
 * address of a private feed can hold a key.
 */
export function reportOf(results: FeedResult[]): string {
  const compared = results.filter(isCompared);
  const comparisons = compared.map(({ comparison }) => comparison);
  const count = (of: (one: Comparison) => number) =>
    comparisons.reduce((sum, one) => sum + of(one), 0);
  const sections = [
    [
      line(compared.length, `of ${results.length} feeds compared`),
      line(
        count(({ inBoth }) => inBoth),
        'posts in the feed and in ReaderWomp',
      ),
      line(
        count(({ missing }) => missing.length),
        'missing in ReaderWomp',
      ),
      line(
        count(({ extra }) => extra.length),
        'extra in ReaderWomp',
      ),
    ],
    titled(
      'Normal differences, in posts:',
      Object.entries(NORMAL).flatMap(([reason, words]) => {
        const posts = count(({ normal }) => normal.filter((one) => one === reason).length);
        return posts === 0 ? [] : [line(posts, words)];
      }),
    ),
    titled('MISSING: in the feed, but not in ReaderWomp', compared.flatMap(missingLines)),
    titled('EXTRA: in ReaderWomp, but not in the feed', compared.flatMap(extraLines)),
    titled(
      'NOT COMPARED: these feeds could not be read now',
      results.flatMap((one) =>
        'unreadable' in one
          ? [`  ${nameOf(one.feed)}: ${printable(withoutAddresses(one.unreadable))}`]
          : [],
      ),
    ),
  ];
  return sections
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

const isCompared = (result: FeedResult): result is Compared => 'comparison' in result;

const differences = ({ comparison: { missing, extra } }: Compared): number =>
  missing.length + extra.length;

const line = (count: number, words: string): string => `${String(count).padStart(7)} ${words}`;

const titled = (title: string, lines: string[]): string[] =>
  lines.length === 0 ? [] : [title, ...lines];

function missingLines(result: Compared): string[] {
  const { missing } = result.comparison;
  if (missing.length === 0) return [];
  return [headingOf(result), ...knownCause(result.feed), ...missing.map(postLine)];
}

function extraLines(result: Compared): string[] {
  const { extra } = result.comparison;
  if (extra.length === 0) return [];
  return [
    headingOf(result),
    ...extra.flatMap(({ post, reason }) => [postLine(post), `      ${EXTRA[reason]}`]),
  ];
}

function knownCause({ riverFeedId, error }: FollowedFeed): string[] {
  if (riverFeedId === null) return ['    RiverWomp does not have this feed yet'];
  if (error === null) return [];
  return [`    RiverWomp cannot read this feed now: ${printable(withoutAddresses(error))}`];
}

/** A feed without a title goes by its address. */
const withoutAddresses = (text: string): string => text.replace(/\S+:\/\/\S+/g, '(an address)');

function headingOf({ feed, host }: Compared): string {
  const hasMoved = host !== new URL(feed.url).host;
  return `  ${nameOf(feed)}${hasMoved ? `, which answers from ${host}` : ''}`;
}

const nameOf = ({ title, url }: FollowedFeed): string =>
  `${printable(withoutAddresses(title))} (${new URL(url).host})`;

interface ShownPost {
  title?: string | null | undefined;
  link?: string | null | undefined;
  publishedAt: Date | undefined;
}

function postLine({ title, link, publishedAt }: ShownPost): string {
  const day = publishedAt?.toISOString().slice(0, 16).replace('T', ' ') ?? 'no date';
  return `    ${day}  ${printable(title || pathOf(link))}`;
}

/** Without the query, where a key would be. */
const pathOf = (link: string | null | undefined): string =>
  link ? `a post without a title at ${new URL(link).pathname}` : 'a post without a title';

/** A stranger wrote it, and control characters can change what a terminal shows. */
const printable = (text: string): string => text.replace(/[\p{Cc}\s]+/gu, ' ').slice(0, 120);
