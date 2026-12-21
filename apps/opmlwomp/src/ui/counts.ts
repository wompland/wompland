/** "1 feed", "2,000 feeds". */
export function countFeeds(count: number): string {
  return count === 1 ? '1 feed' : `${count.toLocaleString('en-US')} feeds`;
}

/** "1 included list", "2 included lists". */
export function countIncludes(count: number): string {
  return count === 1 ? '1 included list' : `${count} included lists`;
}

/** "118 feeds", and "118 feeds and 1 included list" when there are any. */
export function countContents(feeds: number, includes: number): string {
  return includes === 0 ? countFeeds(feeds) : `${countFeeds(feeds)} and ${countIncludes(includes)}`;
}
