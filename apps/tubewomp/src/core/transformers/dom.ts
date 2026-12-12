import type { HtmlDocument, Url } from '@wompland/domain';
import { JSDOM } from 'jsdom';

/** Parses HTML with the WHATWG algorithm, so real-world tag soup gets the browser's tree. */
export function htmlDom(document: HtmlDocument): Document {
  return new JSDOM(document.html, { url: document.url }).window.document;
}

export function xmlDom(xml: string, url: Url | undefined): Document {
  return new JSDOM(xml, { contentType: 'application/xml', ...(url && { url }) }).window.document;
}

/** Resolves `href` to an http(s) URL without its fragment. With no `base`, only a full URL resolves. */
export function resolveHttpUrl(href: string, base?: string): Url | undefined {
  const url = URL.parse(href.trim(), base);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return undefined;
  url.hash = '';
  return url.href as Url;
}

export function resolveHttpUrls(hrefs: string[], base?: string): Url[] {
  const urls = hrefs.map((href) => resolveHttpUrl(href, base));
  return [...new Set(urls.filter((url) => url !== undefined))];
}
