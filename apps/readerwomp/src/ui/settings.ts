import { pageHeading } from '@wompland/pages';
import { html } from 'hono/html';

import { isHiddenFrom, listPageUrl, type ListsProblem, type ListSummary } from '../opml-lists.ts';
import { isComplete, type Connection, type LinkedRiver } from '../setup.ts';
import { apps, type AppsProps } from './app-passwords.ts';
import { countFeeds } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';
import { listProblem, syncStatus, type SyncStatusProps } from './sync-status.ts';

/** The linked list as OpmlWomp has it now, or why it could not be read. */
export type ListState = ListSummary | { problem: ListsProblem };

export interface SettingsProps {
  /** Undefined when no list is linked. */
  list: ListState | undefined;
  /** Undefined while no river reads the list. */
  river: LinkedRiver | undefined;
  /** Undefined while no river reads the list. */
  sync: SyncStatusProps | undefined;
  connection: Connection | undefined;
  apps: AppsProps;
  notice: Html | undefined;
  opmlWompUrl: string;
  riverWompUrl: string;
  issuer: string;
}

export function settingsPage(props: SettingsProps): Html {
  return pageLayout(
    'Settings',
    html`${pageHeading('Settings')} ${props.notice}
      <section class="border-base-content mb-8 border-2 p-6">
        <h2 class="text-h3 mb-3 font-bold">Your list</h2>
        ${props.list === undefined ? noList() : linkedList(props.list, props)}
      </section>
      ${props.sync && posts(props.sync)} ${apps(props.apps)} ${connection(props)}`,
  );
}

function posts(sync: SyncStatusProps): Html {
  return html`<section class="border-base-content mb-8 border-2 p-6">
    <h2 class="text-h3 mb-3 font-bold">Your posts</h2>
    ${syncStatus(sync)}
  </section>`;
}

function noList(): Html {
  return html`<p class="mb-5">You have not chosen a list yet.</p>
    <a class="btn btn-primary" href="/setup">Choose a list</a>`;
}

function linkedList(list: ListState, props: SettingsProps): Html {
  const { river, sync, opmlWompUrl } = props;
  return html`${'problem' in list ? listProblem(list.problem, sync) : details(list, opmlWompUrl)}
    ${
      river === undefined &&
      html`<p class="mb-5">
        RiverWomp does not follow it yet, so no posts come.
        <a class="link link-primary" href="/setup">Finish setting up</a>
      </p>`
    }
    <div class="mb-5" id="unlink-hint">
      <p>
        When you unlink the list, ReaderWomp stops using it. The list and its feeds stay in
        OpmlWomp. ${river && whatHappensTo(river)}
      </p>
      ${'problem' in list ? '' : sharingThatStays(list, props)}
    </div>
    <form method="post" action="/settings/unlink">
      <button class="btn btn-outline" type="submit" aria-describedby="unlink-hint">
        Unlink list
      </button>
    </form>`;
}

function whatHappensTo({ isOurs }: LinkedRiver): string {
  return isOurs
    ? 'The private river that ReaderWomp made for it in RiverWomp is removed.'
    : 'Your river of it in RiverWomp stays, because ReaderWomp did not make it.';
}

/** OpmlWomp lets only the person themselves end a share. */
function sharingThatStays(
  list: ListSummary,
  { opmlWompUrl, riverWompUrl }: SettingsProps,
): Html | undefined {
  if (!list.private || isHiddenFrom(riverWompUrl, list)) return undefined;
  return html`<p class="mt-2">
    RiverWomp can still read the list after that. You can stop it on
    <a class="link link-primary" href="${listPageUrl(opmlWompUrl, list.id)}"
      >the list’s page in OpmlWomp</a
    >.
  </p>`;
}

function details({ id, title, url, feedCount }: ListSummary, opmlWompUrl: string): Html {
  return html`<p class="font-bold">
      <a class="link link-primary" href="${listPageUrl(opmlWompUrl, id)}">${title}</a>
    </p>
    <p class="text-small mb-5 text-(--muted)">${countFeeds(feedCount)}, at ${url}</p>`;
}

/** Only for a connection that ReaderWomp could not get or renew by itself. */
function connection({ list, connection, issuer }: SettingsProps): Html | undefined {
  const hasEnded = list !== undefined && 'problem' in list && list.problem === 'disconnected';
  if (isComplete(connection) && !hasEnded) return undefined;
  const { text, button } = whatConnectingTakes(connection, hasEnded);
  return html`<section class="border-base-content border-2 p-6">
    <h2 class="text-h3 mb-3 font-bold">Connection</h2>
    <p class="mb-5">${text}</p>
    <div class="flex flex-wrap items-center gap-6">
      <a class="btn btn-primary" href="/auth/connect?return_to=%2Fsettings">${button}</a>
      <a class="link link-primary" href="${issuer}/account">Your AuthWomp account</a>
    </div>
  </section>`;
}

function whatConnectingTakes(connection: Connection | undefined, hasEnded: boolean) {
  if (connection === undefined) {
    return { text: 'ReaderWomp is not connected.', button: 'Connect' };
  }
  if (hasEnded) {
    const text = 'The connection has ended. Connect again to go on with your list and your apps.';
    return { text, button: 'Connect again' };
  }
  const text = 'ReaderWomp may not do everything yet that it needs to. Try again once it may.';
  return { text, button: 'Try again' };
}
