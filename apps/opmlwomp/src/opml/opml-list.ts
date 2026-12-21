import type { OpmlSubscriptionList, Url } from '@wompland/domain';

import type { Feed } from '../subscription.ts';

/** An OPML subscription list with one level of folders, which can include other lists. */
export interface OpmlList extends OpmlSubscriptionList {
  /** The feeds in no folder. */
  subscriptions: Feed[];
  /** Each has an address of its own. */
  includes: OpmlInclude[];
  /** Each has a title of its own. */
  folders: OpmlFolder[];
}

/** Another OPML list, which readers fetch from its own address. */
export interface OpmlInclude {
  title: string;
  url: Url;
}

export interface OpmlFolder {
  title: string;
  subscriptions: Feed[];
}
