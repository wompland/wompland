/**
 * Compares the posts in ReaderWomp with the original feeds, and says which are missing or extra.
 * It only reads the database, so it can run beside ReaderWomp. See deploy/README.md.
 *
 *   node src/compare-feeds.ts [account id]
 *
 * It ends with 0 when nothing is missing or extra, 1 when something is, and 2 when it could not
 * compare anything.
 */
import { outboundFetchFor } from '@wompland/outbound';

import { compareFeed } from './comparison/compare.ts';
import { readOriginalFeed, UnreadableFeedError } from './comparison/original-feed.ts';
import { hasDifferences, reportOf, type FeedResult } from './comparison/report.ts';
import { databasePath } from './config.ts';
import { Database } from './db/database.ts';
import { heldFeed } from './db/held-posts.ts';
import { PostRepository } from './db/posts.ts';
import { SetupRepository } from './db/setups.ts';
import { SyncRepository } from './db/syncs.ts';
import { personId, type PersonId } from './person.ts';
import type { FollowedFeed } from './posts.ts';

/** Two feeds of 4 MB at once leave room for ReaderWomp in the 256 MB they share on the server. */
const HOSTS_AT_ONCE = 2;

const outbound = outboundFetchFor({
  // For local development only, as in RiverWomp.
  allowPrivateNetworks: process.env.ALLOW_PRIVATE_NETWORKS === 'true',
});

/** Why nothing can be compared, in words for the person who runs the script. */
class CannotCompareError extends Error {}

async function main(): Promise<void> {
  const db = new Database(databasePath(process.env), { readOnly: true });
  const person = chosenPerson(db, process.argv[2]);
  const syncedAt = lastSync(db, person);
  const feeds = new PostRepository(db).followedFeeds(person);
  if (feeds.length === 0) throw new CannotCompareError('The list has no feeds.');
  console.log(
    `Comparing ${feeds.length} feeds with what ReaderWomp had at ${syncedAt.toISOString()}\n`,
  );
  const results = await inTurns(feeds, (feed) => compare(db, feed, syncedAt));
  console.log(reportOf(results));
  if (results.every((one) => 'unreadable' in one)) {
    throw new CannotCompareError('None of the feeds can be read now.');
  }
  process.exitCode = hasDifferences(results) ? 1 : 0;
}

function chosenPerson(db: Database, asked: string | undefined): PersonId {
  const people = new SetupRepository(db).peopleWithRivers();
  const [first, ...others] = people;
  if (first === undefined) throw new CannotCompareError('Nobody has set up ReaderWomp yet.');
  if (asked === undefined && others.length === 0) return first;
  if (asked !== undefined && people.includes(personId(asked))) return personId(asked);
  throw new CannotCompareError(
    `Say whose feeds to compare, with an account id from AuthWomp:\n${people.join('\n')}`,
  );
}

function lastSync(db: Database, person: PersonId): Date {
  const { finishedAt, opmlWomp, riverWomp } = new SyncRepository(db).state(person);
  if (finishedAt === undefined)
    throw new CannotCompareError('The first sync has not finished yet.');
  if (opmlWomp)
    console.log(`OpmlWomp has not given the list since ${opmlWomp.since.toISOString()}.`);
  if (riverWomp)
    console.log(`RiverWomp has given no posts since ${riverWomp.since.toISOString()}.`);
  return finishedAt;
}

async function compare(db: Database, feed: FollowedFeed, syncedAt: Date): Promise<FeedResult> {
  try {
    const { items, host } = await readOriginalFeed(feed.url, outbound);
    // Read after the feed, so that a sync in the meantime makes no difference.
    const held = heldFeed(db, feed.id);
    return { feed, host, comparison: compareFeed(items, held, { now: new Date(), syncedAt }) };
  } catch (error) {
    if (error instanceof UnreadableFeedError) return { feed, unreadable: error.message };
    throw error;
  }
}

/** Asks a few hosts at once, and each host for one feed at a time. Keeps the order of `feeds`. */
async function inTurns(
  feeds: FollowedFeed[],
  work: (feed: FollowedFeed) => Promise<FeedResult>,
): Promise<FeedResult[]> {
  const results = new Map<FollowedFeed, FeedResult>();
  const hosts = Map.groupBy(feeds, ({ url }) => new URL(url).host).values();
  const askHosts = async () => {
    for (const feedsOfHost of hosts) {
      for (const feed of feedsOfHost) results.set(feed, await work(feed));
    }
  };
  await Promise.all(Array.from({ length: HOSTS_AT_ONCE }, askHosts));
  return feeds.map((feed) => results.get(feed)!);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof CannotCompareError ? error.message : error);
  process.exitCode = 2;
}
