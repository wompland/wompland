import { escapeHtml } from '../parse/html.ts';
import { httpUrl } from '../parse/links.ts';
import { sanitizeHtml } from '../parse/sanitize.ts';
import type { OutlineNode } from '../types.ts';
import { boldFirstSentence } from './bold.ts';
import { markdownHtml } from './markdown.ts';

/** The class a parent's flag gives the list of its subs. The first one set wins. */
const LIST_CLASSES = [
  ['flnumberedsubs', ' ulNumberedSubs'],
  ['flbulletedsubs', ' ulBulletedSubs'],
  ['flcodesubs', ' ulCodeSubs'],
] as const;

const isTrue = (value: OutlineNode[string]): boolean =>
  typeof value === 'string' && (value === '1' || value.toLowerCase() === 'true');

const text = (node: OutlineNode): string => (typeof node.text === 'string' ? node.text : '');

/** An attribute's value as an http(s) URL, resolved against `link`, escaped for a quoted attribute. */
function url(value: OutlineNode[string], link: string | undefined): string | undefined {
  const href = typeof value === 'string' ? httpUrl(value, link) : undefined;
  return href === undefined ? undefined : escapeHtml(href);
}

/**
 * A `<source:outline>` in the markup and class names of Dave Winer's
 * oldSchoolStyleOutlineRender, which the river's CSS and a host page's CSS target. A
 * node with subs is a titled post, and one without is a single paragraph. Every
 * node's text goes through the sanitizer, every URL through `httpUrl`, and the rest
 * is written here, so the result needs no further check. Relative URLs in the text
 * resolve against `link`, the item's link. An outline is at most MAX_OUTLINE_DEPTH
 * levels deep, from the parser or from `storedOutline`, so the walk down its subs
 * needs no limit of its own.
 */
export function outlineBody(outline: OutlineNode, link?: string): string {
  if (outline.subs === undefined)
    return `<div class="divSingularItem">${nodeHtml(outline, boldFirstSentence(nodeText(outline, link)), link)}</div>`;
  const title = `<span class="spTitleLink">${nodeText(outline, link)}</span>`;
  const permalink = url(outline.permalink, link);
  const linked = permalink === undefined ? title : `<a href="${permalink}">${title}</a>`;
  return `<div class="divTitledItem"><div class="divTitle">${nodeHtml(outline, linked, link)}</div>${subsHtml(outline, 0, link)}</div>`;
}

function nodeText(node: OutlineNode, link?: string): string {
  if (node.type !== 'markdown') return sanitizeHtml(text(node), link);
  return `<span class="spRenderedMarkdown">${markdownHtml(text(node), link)}</span>`;
}

/** A node's `content` with its pictures before it and its permalink after it. */
function nodeHtml(node: OutlineNode, content: string, link?: string): string {
  const inlineImage = url(node.inlineimage, link);
  const permalink = url(node.permalink, link);
  const parts = [
    rightMarginImage(node, link),
    inlineImage === undefined ? '' : `<div><img class="imgInline" src="${inlineImage}"></div>`,
    content,
    permalink === undefined
      ? ''
      : `<span class="spPermaLink"><a href="${permalink}" title="Direct link to this item.">#</a></span>`,
  ].join('');
  return inlineImage === undefined ? parts : `<div class="divInlineImage">${parts}</div>`;
}

function rightMarginImage(node: OutlineNode, link?: string): string {
  const image = url(node.image, link);
  if (image === undefined) return '';
  const img = `<img class="imgRightMargin" src="${image}">`;
  const imageLink = url(node.imagelink, link);
  return imageLink === undefined
    ? img
    : `<a class="anchorRightMargin" href="${imageLink}">${img}</a>`;
}

/** The subs of `parent`: one markdown document, or a list with nested lists as siblings. */
function subsHtml(parent: OutlineNode, level: number, link?: string): string {
  if (parent.type === 'markdown')
    return `<div class="divMarkdownText">${markdownHtml(subsMarkdown(parent, false), link)}</div>`;
  const added = LIST_CLASSES.find(([flag]) => isTrue(parent[flag]))?.[1] ?? '';
  const collapsed = isTrue(parent.collapse) ? ' ulCollapsed' : '';
  const items = (parent.subs ?? [])
    .filter((sub) => !isTrue(sub.iscomment))
    .map((sub) => {
      const nested = sub.subs === undefined ? '' : subsHtml(sub, level + 1, link);
      return `<li>${nodeHtml(sub, nodeText(sub, link), link)}</li>${nested}`;
    });
  return `<ul class="ulLevel${level}${added}${collapsed}">${items.join('')}</ul>`;
}

/** Every node under `parent` as a paragraph, or as a line where single spacing is on. */
function subsMarkdown(parent: OutlineNode, singleSpaced: boolean): string {
  const single =
    parent.flsinglespacemarkdown === undefined
      ? singleSpaced
      : isTrue(parent.flsinglespacemarkdown);
  const lines = (parent.subs ?? []).map(
    (sub) => `${text(sub)}${single ? '\n' : '\n\n'}${subsMarkdown(sub, single)}`,
  );
  return lines.join('') + (single && !singleSpaced ? '\n' : '');
}
