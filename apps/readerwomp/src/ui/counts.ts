export function count(n: number, thing: string): string {
  return n === 1 ? `1 ${thing}` : `${n.toLocaleString('en')} ${thing}s`;
}

export const countFeeds = (n: number) => count(n, 'feed');
