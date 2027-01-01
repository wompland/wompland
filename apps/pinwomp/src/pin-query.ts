/** Which pins of a shelf a list shows, and how. The address of the list says all of it. */
export interface PinQuery extends PinFilter {
  sort: Sort;
  view: View;
  /** From 1. */
  page: number;
}

export interface PinFilter {
  /** Words that each have to be somewhere in a pin. */
  search?: string | undefined;
  tag?: string | undefined;
  untagged?: boolean | undefined;
  show?: Show | undefined;
}

export const SHOWS = ['all', 'unread', 'read'] as const;
export type Show = (typeof SHOWS)[number];
export const SORTS = ['newest', 'oldest', 'a-z', 'z-a'] as const;
export type Sort = (typeof SORTS)[number];
export const VIEWS = ['expanded', 'compact'] as const;
export type View = (typeof VIEWS)[number];

/** Anything that an address gets wrong counts as not said, so that every address shows a list. */
export function parsePinQuery(params: Record<string, string | undefined>): PinQuery {
  const page = Number(params.page);
  return {
    search: params.search?.trim() || undefined,
    tag: params.tag?.trim().toLowerCase() || undefined,
    untagged: params.untagged === '1',
    show: oneOf(SHOWS, params.show),
    sort: oneOf(SORTS, params.sort),
    view: oneOf(VIEWS, params.view),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** What the address of a list has to say, which leaves out what goes without saying. */
export function pinQueryParams(query: PinQuery): [name: string, value: string][] {
  const { search, tag, untagged, show = 'all', sort, view, page } = query;
  const params: [string, string | undefined][] = [
    ['search', search],
    ['tag', tag],
    ['untagged', untagged ? '1' : undefined],
    ['show', show === 'all' ? undefined : show],
    ['sort', sort === 'newest' ? undefined : sort],
    ['view', view === 'expanded' ? undefined : view],
    ['page', page === 1 ? undefined : String(page)],
  ];
  return params.filter((param): param is [string, string] => param[1] !== undefined);
}

/** With its `?`, or nothing for the plain list. */
export function pinQueryString(query: PinQuery): string {
  const params = new URLSearchParams(pinQueryParams(query)).toString();
  return params === '' ? '' : `?${params}`;
}

/** The first choice is what a list does when nothing is said. */
function oneOf<Choice extends string>(
  choices: readonly [Choice, ...Choice[]],
  text: string | undefined,
): Choice {
  return choices.find((choice) => choice === text) ?? choices[0];
}
