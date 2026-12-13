/** A tag, or the full stop that ends a sentence: one before whitespace or a tag. */
const TAG_OR_SENTENCE_END = /<[^>]*>|\.(?=\s|<)/g;
const TAG_OR_TEXT = /<[^>]*>|[^<]+/g;

/**
 * Sanitized markup with its first sentence in bold, as riverviewer.js shows a post
 * that has no title. Each run of text is wrapped on its own, so no tag is crossed.
 * Markup with no sentence end is bold throughout.
 */
export function boldFirstSentence(html: string): string {
  const end = firstSentenceEnd(html);
  const bold = html
    .slice(0, end)
    .replace(TAG_OR_TEXT, (part) =>
      part.startsWith('<') || part.trim() === '' ? part : `<b>${part}</b>`,
    );
  return bold + html.slice(end);
}

function firstSentenceEnd(html: string): number {
  for (const match of html.matchAll(TAG_OR_SENTENCE_END))
    if (match[0] === '.') return match.index + 1;
  return html.length;
}
