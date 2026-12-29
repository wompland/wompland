import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import type { ContentFiles } from '../content/content-files.ts';
import { textOf } from '../content/post-kinds.ts';
import type { FilePath } from '../file-path.ts';
import { MAX_TEXT_BYTES, type FileContent } from '../workspace-files.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { markdownSafe, WEBMENTION_KINDS, type Webmention } from './webmention.ts';

const ENDING = '.json';
const MAX_READABLE_LENGTH = 80;

type Json = Record<string, unknown>;
/** The comments on one page. SiteWomp keeps what it does not know, such as comments of Geekity CMS. */
type CommentFile = Json & { comments: Json[] };

/** A site and the folder where 11ty-mdweb looks for its comments. */
export interface CommentPlace {
  site: Site;
  folder: string;
}

export interface ApprovedWebmentions {
  webmentions: Webmention[];
  /** Why some files could not be read. */
  problems: string[];
}

/** Next to the settings of the site, such as `content/_data/comments`. */
export const commentsFolder = (settings: string) => posix.join(posix.dirname(settings), 'comments');

/** The approved webmentions of a site. They are in its files, so that a build shows them and git keeps them. */
export class CommentFiles {
  readonly #files: ContentFiles;

  constructor(files: ContentFiles) {
    this.#files = files;
  }

  /** One bad file does not hide the others. */
  async all({ site, folder }: CommentPlace): Promise<ApprovedWebmentions> {
    const webmentions: Webmention[] = [];
    const problems: string[] = [];
    for (const [name, file] of await this.#files.list(site, folder, ENDING)) {
      try {
        const { post, comments } = parse(name, file);
        webmentions.push(
          ...comments.flatMap((comment) => webmentionIn(comment, textOf(post)) ?? []),
        );
      } catch (error) {
        if (!(error instanceof SiteProblem)) throw error;
        problems.push(error.message);
      }
    }
    return { webmentions, problems };
  }

  async find(place: CommentPlace, permalink: string, id: string): Promise<Webmention | undefined> {
    const { comments } = await this.#read(place, permalink);
    const comment = comments.find((one) => one.id === id);
    return comment && webmentionIn(comment, permalink);
  }

  /** Publishes a webmention, in the place of the one with its id if there is one. */
  async put(place: CommentPlace, webmention: Webmention, author: string): Promise<void> {
    const { id, permalink } = webmention;
    await this.#change(place, permalink, author, (comments) => {
      const index = comments.findIndex((one) => one.id === id);
      return index < 0
        ? [...comments, entryOf(webmention)]
        : comments.with(index, { ...comments[index], ...entryOf(webmention) });
    });
  }

  async remove(place: CommentPlace, permalink: string, id: string, author: string): Promise<void> {
    await this.#change(place, permalink, author, (comments) =>
      comments.filter((one) => one.id !== id),
    );
  }

  async #change(
    place: CommentPlace,
    permalink: string,
    author: string,
    change: (comments: Json[]) => Json[],
  ): Promise<void> {
    const { path, version, text, comments, rest } = await this.#read(place, permalink);
    const changed = change(comments);
    if (changed.length === 0) {
      if (version === undefined) return;
      const deletions = [{ path, version }];
      return this.#files.save(place.site, { writes: [], deletions }, author);
    }
    const content = asJson({ ...rest, post: permalink, comments: changed });
    if (content === text) return;
    if (Buffer.byteLength(content) > MAX_TEXT_BYTES) {
      throw new SiteProblem(
        `${permalink} has no room for more. Take another webmention off that page first.`,
      );
    }
    const writes = [{ path, content, version }];
    await this.#files.save(place.site, { writes, deletions: [] }, author);
  }

  async #read({ site, folder }: CommentPlace, permalink: string) {
    const path = `${folder}/${fileNameOf(permalink)}` as FilePath;
    const file = await this.#files.read(site, path);
    if (file === undefined) {
      return { path, version: undefined, text: undefined, comments: [], rest: {} };
    }
    const { comments, ...rest } = parse(path, file);
    return { path, version: file.version, text: file.text, comments, rest };
  }
}

/** As Geekity CMS and 11ty-mdweb name it. */
export function fileNameOf(permalink: string): string {
  const readable = permalink
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_READABLE_LENGTH)
    .replace(/^-|-$/g, '');
  const digits = createHash('sha256').update(permalink).digest('hex').slice(0, 16);
  return `${readable === '' ? '' : `${readable}-`}${digits}${ENDING}`;
}

function parse(path: string, { text }: FileContent): CommentFile {
  try {
    const json: unknown = JSON.parse(text ?? '');
    if (isObject(json)) {
      const { comments = [] } = json;
      if (Array.isArray(comments) && comments.every(isObject)) return { ...json, comments };
    }
  } catch {
    // The person reads the same either way.
  }
  throw new SiteProblem(`${path} is not a file with comments that SiteWomp can read.`);
}

function entryOf({ id, kind, author, text, submitted, source }: Webmention): Json {
  return {
    id,
    source: 'webmention',
    kind,
    status: 'approved',
    author: { name: author.name, url: author.url || null, avatar: null },
    content: { markdown: text, html: htmlOf(text) },
    submitted,
    inReplyTo: null,
    url: markdownSafe(source),
  };
}

/** Undefined for a comment that is no webmention, or that readers do not see. */
function webmentionIn(comment: Json, permalink: string): Webmention | undefined {
  if (comment.source !== 'webmention' || comment.status !== 'approved') return undefined;
  const author = isObject(comment.author) ? comment.author : {};
  const content = isObject(comment.content) ? comment.content : {};
  return {
    id: textOf(comment.id),
    source: textOf(comment.url),
    permalink,
    kind: WEBMENTION_KINDS.find((kind) => kind === comment.kind) ?? 'mention',
    author: { name: textOf(author.name), url: textOf(author.url) },
    text: textOf(content.markdown),
    submitted: textOf(comment.submitted),
  };
}

/** 11ty-mdweb puts it on the page as it is, so nothing in the text may be HTML. */
function htmlOf(text: string): string {
  if (text === '') return '';
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const paragraphs = escaped.split('\n\n').map((part) => `<p>${part.replaceAll('\n', '<br>')}</p>`);
  return paragraphs.join('');
}

const asJson = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
