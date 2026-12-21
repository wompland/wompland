import type { Url } from '@wompland/domain';

import { cleanTitle, parseSubscription, titleOrHost, type Feed } from '../subscription.ts';
import { webUrl } from '../web-url.ts';
import { attribute, child, children, childText, parseXml } from '../xml.ts';
import type { OpmlFolder, OpmlInclude, OpmlList } from './opml-list.ts';

export class NotOpmlError extends Error {}

/**
 * What an OPML document lists: feeds, the folders they are in, and other lists it
 * includes. Folders nest in OPML but not here, so a feed goes to its innermost one, and
 * an included list to none. An outline whose address is not a web address is left out,
 * and so is a feed or an included list that came earlier. Throws a `NotOpmlError` for
 * any other kind of document.
 */
export function readOpml(text: string): OpmlList {
  const opml = child(parsed(text), 'opml');
  if (opml === undefined) throw new NotOpmlError('The document has no <opml> element.');
  const found = children(child(opml, 'body'), 'outline').flatMap((outline) => findingsIn(outline));
  return { title: childText(child(opml, 'head'), 'title') ?? '', ...arranged(found) };
}

function parsed(text: string): unknown {
  try {
    return parseXml(text);
  } catch (error) {
    throw new NotOpmlError('The document is not XML.', { cause: error });
  }
}

/** Something an outline stands for, in document order. */
type Finding =
  | { kind: 'folder'; title: string }
  | { kind: 'include'; include: OpmlInclude }
  | { kind: 'feed'; feed: Feed; folderTitle: string | undefined };

/** What an outline and those inside it stand for, given the folder they are in, if any. */
function findingsIn(outline: unknown, folderTitle?: string): Finding[] {
  const source = folderSource(outline);
  // The feeds inside are FreshRSS's copy of that list.
  if (source !== undefined) return [{ kind: 'include', include: includeOf(outline, source) }];
  const finding = findingOf(outline, folderTitle);
  const innerTitle = finding?.kind === 'folder' ? finding.title : folderTitle;
  const inside = children(outline, 'outline').flatMap((inner) => findingsIn(inner, innerTitle));
  return finding === undefined ? inside : [finding, ...inside];
}

function findingOf(outline: unknown, folderTitle: string | undefined): Finding | undefined {
  const url = includedUrl(outline);
  if (url !== undefined) return { kind: 'include', include: includeOf(outline, url) };
  const feed = asFeed(outline);
  if (feed !== undefined) return { kind: 'feed', feed, folderTitle };
  const title = isFolder(outline) ? cleanTitle(titleOf(outline)) : '';
  return title === '' ? undefined : { kind: 'folder', title };
}

/** The OPML list that FreshRSS fills a folder from. */
function folderSource(outline: unknown): Url | undefined {
  return isFolder(outline) ? webUrl(attribute(outline, 'frss:opmlUrl')) : undefined;
}

function isFolder(outline: unknown): boolean {
  return !/^(?:include|link)$/.test(typeOf(outline)) && attribute(outline, 'xmlUrl') === undefined;
}

/**
 * The OPML list that an outline puts in its own place. OPML 2.0 says a link does so too
 * when its address ends in ".opml". Any other link is a page to open.
 */
function includedUrl(outline: unknown): Url | undefined {
  const type = typeOf(outline);
  if (type !== 'include' && type !== 'link') return undefined;
  const url = webUrl(attribute(outline, 'url'));
  if (url === undefined || type === 'include') return url;
  return /\.opml$/i.test(new URL(url).pathname) ? url : undefined;
}

function includeOf(outline: unknown, url: Url): OpmlInclude {
  return { title: titleOrHost(titleOf(outline), url), url };
}

function asFeed(outline: unknown): Feed | undefined {
  return parseSubscription({
    title: titleOf(outline),
    feedUrl: attribute(outline, 'xmlUrl'),
    siteUrl: attribute(outline, 'htmlUrl'),
    description: attribute(outline, 'description'),
  });
}

function typeOf(outline: unknown): string {
  return attribute(outline, 'type')?.toLowerCase() ?? '';
}

function titleOf(outline: unknown): string {
  return attribute(outline, 'title') ?? attribute(outline, 'text') ?? '';
}

/** Puts each feed and included list in one place, and merges the folders that share a title. */
function arranged(findings: Finding[]): Omit<OpmlList, 'title'> {
  const subscriptions: Feed[] = [];
  const includes = new Map<Url, OpmlInclude>();
  const folders = new Map<string, OpmlFolder>();
  const seen = new Set<Url>();
  for (const finding of findings) {
    if (finding.kind === 'folder') {
      const { title } = finding;
      if (!folders.has(title)) folders.set(title, { title, subscriptions: [] });
    } else if (finding.kind === 'include') {
      const { include } = finding;
      if (!includes.has(include.url)) includes.set(include.url, include);
    } else if (!seen.has(finding.feed.feedUrl)) {
      seen.add(finding.feed.feedUrl);
      const folder = folders.get(finding.folderTitle ?? '');
      (folder?.subscriptions ?? subscriptions).push(finding.feed);
    }
  }
  return {
    subscriptions,
    includes: [...includes.values()],
    folders: [...folders.values()].filter((folder) => folder.subscriptions.length > 0),
  };
}
