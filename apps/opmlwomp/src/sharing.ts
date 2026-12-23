import type { ListChangeNotice, SharedWithWomp, Url } from '@wompland/domain';
import type { FetchWithToken, OidcClient } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';

import type { Config } from './config.ts';
import type { List } from './db/lists.ts';
import type { Store } from './db/store.ts';

/** A womp from OpmlWomp's settings that people can let read their private lists. */
export interface SharingWomp extends SharedWithWomp {
  /** The origin it is at. */
  url: Url;
  /** Who its tokens say it is. */
  clientId: string;
}

/** The womps that may read the list while it is private. One that left the settings no longer may. */
export function wompsReading(
  list: List,
  { store, config }: { store: Store; config: Pick<Config, 'sharingWomps'> },
): SharingWomp[] {
  return config.sharingWomps.filter(({ clientId }) => store.lists.isSharedWith(list, clientId));
}

/**
 * Tells a womp that the list at this path changed, without waiting for it. A failure is only
 * logged, since the womp still finds the change when it next polls.
 */
export type NotifyWomp = (womp: SharingWomp, path: string) => void;

/** Where a womp takes a `ListChangeNotice`. */
const NOTICE_PATH = '/api/list-changes';

const NOTICE_TIMEOUT_MS = 10_000;

export function wompNotifier(
  signIn: Pick<OidcClient, 'destination' | 'appUrl'>,
  womps: SharingWomp[],
): NotifyWomp {
  const callers = new Map(
    womps.map(({ url, clientId }) => [
      clientId,
      signIn.destination(url).asApp('riverwomp.lists.notify'),
    ]),
  );
  return ({ name, clientId }, path) => {
    const call = callers.get(clientId);
    if (call === undefined) throw new Error(`${name} is not in the settings`);
    sendNotice(call, { url: (signIn.appUrl + path) as Url }).catch((error: unknown) =>
      log.warn(`Could not tell ${name} that a list changed: ${String(error)}`),
    );
  };
}

async function sendNotice(call: FetchWithToken, notice: ListChangeNotice): Promise<void> {
  const response = await call(NOTICE_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(notice),
    signal: AbortSignal.timeout(NOTICE_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}
