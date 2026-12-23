import { SignedOut, type Mark } from './outbox.ts';

const TIMEOUT_MS = 15_000;

interface MarkupPolicy {
  createHTML: (markup: string) => string;
}
/** TypeScript's own types do not have Trusted Types yet. */
declare global {
  interface Window {
    trustedTypes?: { createPolicy: (name: string, rules: MarkupPolicy) => MarkupPolicy };
  }
}

const asSent = { createHTML: (markup: string) => markup };

/**
 * The only policy that the page allows. It passes on what ReaderWomp's own server sent, which has
 * cleaned the posts in it, and nothing else on the page can write markup.
 */
const policy = window.trustedTypes?.createPolicy('reader', asSent) ?? asSent;

/** Part of a page. It fails when ReaderWomp does not answer or the person is signed out. */
export async function fetchMarkup(path: string): Promise<string> {
  const response = await ask(path);
  return response.text();
}

export function markupFrom(markup: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = policy.createHTML(markup);
  return document.importNode(template.content, true);
}

export interface PostState {
  id: number;
  isRead: boolean;
  isStarred: boolean;
}

export interface UnreadCounts {
  all: number;
  /** In the list that the page shows. */
  shown: number;
  feeds: { id: number; unread: number }[];
  folders: { title: string; unread: number }[];
}

export interface Updates {
  newPosts: number;
  posts: PostState[];
  unread: UnreadCounts;
}

/** What is new in a list since a moment, and how the posts on the page are now. */
export async function fetchUpdates(shown: {
  list: string;
  since: string;
  posts: number[];
}): Promise<Updates> {
  const headers = { 'Content-Type': 'application/json' };
  const response = await ask('/updates', { method: 'POST', headers, body: JSON.stringify(shown) });
  return (await response.json()) as Updates;
}

const FIELDS = {
  read: { true: 'read', false: 'unread' },
  starred: { true: 'star', false: 'unstar' },
} as const;

export async function sendMarks(marks: Mark[]): Promise<void> {
  const body = new URLSearchParams(
    marks.map(({ post, what, is }) => [FIELDS[what][`${is}`], String(post)]),
  );
  // It goes on when the person leaves the page at once.
  await ask('/marks', { method: 'POST', body, keepalive: true });
}

async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 401) throw new SignedOut();
  if (!response.ok) throw new Error(`ReaderWomp answered ${response.status} to ${path}`);
  return response;
}
