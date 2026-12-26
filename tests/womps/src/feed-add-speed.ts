/**
 * Measures how long someone who adds a feed in NetNewsWire waits for its posts, with every womp in
 * a process of its own: `pnpm --filter womps-tests feed-add-speed [runs]`. The runs go side by side.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { startReaderInAnApp, startSlowBlog } from './reader-in-an-app.ts';

/** Posts that take longer came with a poll of the womps, which can take ten minutes. */
const PATIENCE_MS = 30_000;
/** What the site of a feed took that was added in production. */
const BLOG_ANSWERS_AFTER_MS = 700;
const POSTS = 10;

interface Run {
  /** Until the app is done adding the feed, and has asked for its posts. */
  addedMs: number;
  /** How many posts the app has then, without another refresh. */
  postsAtOnce: number;
  /** Until ReaderWomp has the posts. Undefined when they did not come. */
  postsMs: number | undefined;
}

async function measure(): Promise<Run> {
  const blog = await startSlowBlog(POSTS, BLOG_ANSWERS_AFTER_MS);
  const { app, stop } = await startReaderInAnApp();
  try {
    const start = performance.now();
    const elapsed = () => performance.now() - start;
    const feed = await app.addFeed(blog.feedUrl, 'Blogs');
    const addedMs = elapsed();
    const postsAtOnce = app.articles.size;
    let isThere = postsAtOnce === POSTS;
    while (!isThere && elapsed() < PATIENCE_MS) {
      await delay(250);
      isThere = (await app.ids({ feed })).length === POSTS;
    }
    return { addedMs, postsAtOnce, postsMs: isThere ? elapsed() : undefined };
  } finally {
    await stop();
    blog.stop();
  }
}

const seconds = (ms: number) => (ms / 1000).toFixed(2);

const results = await Promise.allSettled(
  Array.from({ length: Number(process.argv[2] ?? 5) }, measure),
);
console.table(
  results.map((result) => {
    if (result.status === 'rejected') return { failed: String(result.reason) };
    const { addedMs, postsAtOnce, postsMs } = result.value;
    return {
      'added (s)': seconds(addedMs),
      'posts at once': `${postsAtOnce} of ${POSTS}`,
      'posts there (s)':
        postsMs === undefined ? `not in ${seconds(PATIENCE_MS)}` : seconds(postsMs),
    };
  }),
);
process.exitCode = results.some(({ status }) => status === 'rejected') ? 1 : 0;
