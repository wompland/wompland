/** Dark enough for white letters on all of them, and to be told apart on light and dark pages. */
const COLORS = [
  '#287d22',
  '#8f4a00',
  '#1f6f8b',
  '#8a2f5c',
  '#5a4fa3',
  '#a33a2a',
  '#3f6b57',
  '#5e5a4e',
];

/** What stands in for a feed's icon: the first letter of its title in a colored square, as SVG. */
export function letterIcon({ id, title }: { id: number; title: string }): string {
  const letter = (/[\p{L}\p{N}]/u.exec(title)?.[0] ?? '?').toUpperCase().slice(0, 2);
  const color = COLORS[id % COLORS.length]!;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${color}"/><text x="16" y="23" font-family="Archivo,Helvetica,Arial,sans-serif" font-size="21" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
}
