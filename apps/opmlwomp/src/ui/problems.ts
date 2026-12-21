import type { Url } from '@wompland/domain';
import { html } from 'hono/html';

import type { ListedFeed, ListedInclude } from '../db/lists.ts';
import type { Problem } from '../problems.ts';
import { countContents, countIncludes } from './counts.ts';
import type { Html } from './layout.ts';
import { failingText, goneText } from './problem-text.ts';

/** Finds what is wrong with the feeds and included lists of one list. */
export class ListProblems {
  private readonly byAddress: Map<string, Problem[]>;

  constructor(problems: Problem[]) {
    this.byAddress = Map.groupBy(problems, ({ readAs, url }) => `${readAs} ${url}`);
  }

  ofFeed({ feedUrl }: ListedFeed): Problem[] {
    return this.byAddress.get(`feed ${feedUrl}`) ?? [];
  }

  ofInclude({ url }: ListedInclude): Problem[] {
    return this.byAddress.get(`list ${url}`) ?? [];
  }
}

export const feedAnchor = ({ id }: ListedFeed) => `feed-${id}`;
export const includeAnchor = ({ id }: ListedInclude) => `include-${id}`;

/** Says how much of the list is broken, with a link to each. */
export function attentionNote(feeds: ListedFeed[], includes: ListedInclude[]): Html {
  const broken = feeds.length + includes.length;
  if (broken === 0) return html``;
  const links = [
    ...feeds.map((feed) => ({ anchor: feedAnchor(feed), title: feed.title })),
    ...includes.map((include) => ({ anchor: includeAnchor(include), title: include.title })),
  ];
  return html`<section
    class="border-error bg-base-200 mb-6 border-2 px-4 py-3"
    aria-labelledby="attention"
  >
    <h2 class="font-bold" id="attention">
      ${attentionCount(feeds.length, includes.length)} ${broken === 1 ? 'needs' : 'need'} attention
    </h2>
    <ul class="text-small mt-1 flex flex-wrap gap-x-4 gap-y-1">
      ${links.map(
        ({ anchor, title }) =>
          html`<li class="min-w-0">
            <a class="link wrap-anywhere" href="#${anchor}">${title}</a>
          </li>`,
      )}
    </ul>
  </section>`;
}

/** "3 feeds", "1 included list", "3 feeds and 1 included list". */
const attentionCount = (feeds: number, includes: number) =>
  feeds === 0 ? countIncludes(includes) : countContents(feeds, includes);

/** What is wrong with one feed or included list, a line for each problem. */
export function problemLines(problems: Problem[], listed: ReadonlySet<Url>): Html[] {
  const now = new Date();
  return problems.map((problem) => {
    switch (problem.kind) {
      case 'failing':
        return brokenLine(failingText(problem, now));
      case 'gone':
        return brokenLine(goneText(problem.since, now));
      case 'moved':
        return movedLine(problem.movedTo, listed.has(problem.movedTo));
    }
  });
}

function brokenLine(text: string): Html {
  return html`<p
    class="border-error text-error text-small mt-1 border-l-4 pl-2 font-semibold wrap-anywhere"
  >
    ${text}
  </p>`;
}

function movedLine(movedTo: Url, alreadyListed: boolean): Html {
  return html`<p class="border-warning text-small mt-1 border-l-4 pl-2 wrap-anywhere">
    <span class="font-semibold">Moved to</span>
    <a class="link font-mono text-label" href="${movedTo}">${movedTo}</a>${
      alreadyListed ? ', which this list already has. You can remove this one.' : ''
    }
  </p>`;
}

/** Changes the address of a feed that moved to where it is now. */
export function updateAddressForm(
  path: string,
  { title }: ListedFeed,
  problems: Problem[],
  listed: ReadonlySet<Url>,
): Html {
  const move = problems.find((problem) => problem.kind === 'moved');
  if (move === undefined || listed.has(move.movedTo)) return html``;
  return html`<form method="post" action="${path}/address">
    <input type="hidden" name="address" value="${move.movedTo}" />
    <button class="btn btn-sm btn-primary" type="submit" aria-label="Update address: ${title}">
      Update address
    </button>
  </form>`;
}
