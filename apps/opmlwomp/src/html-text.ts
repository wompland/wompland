import { Parser } from 'htmlparser2';

/** The text a browser would show for a piece of HTML. */
export function htmlText(html: string): string {
  let text = '';
  new Parser({ ontext: (part) => (text += part) }).end(html);
  return text;
}
