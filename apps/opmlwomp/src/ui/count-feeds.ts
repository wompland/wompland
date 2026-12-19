/** "1 feed", "2,000 feeds". */
export function countFeeds(count: number): string {
  return count === 1 ? '1 feed' : `${count.toLocaleString('en-US')} feeds`;
}
