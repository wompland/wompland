import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { html } from 'hono/html';

import { hashesOf, newPassword } from '../app-passwords.ts';
import { GOOGLE_READER_PATH } from '../google-reader/routes.ts';
import { isComplete } from '../setup.ts';
import { MAX_NAME_LENGTH, newPasswordPage, type AppSignIn } from '../ui/app-passwords.ts';
import { Calendar } from '../ui/calendar.ts';
import { settingsPage } from '../ui/settings.ts';
import type { AppDeps } from './app.ts';
import { connectionNotice } from './connection-notice.ts';
import { formText } from './form-text.ts';
import { isDisconnected, linkedList } from './linked-list.ts';
import { pageSender, personOf, type PersonContext } from './person-context.ts';
import { syncAfterConnecting } from './sync-after-connecting.ts';
import { syncStatusOf } from './sync-status-of.ts';
import { timeZoneOf } from './time-zone.ts';
import { unlinkList, unlinkNotice } from './unlink-list.ts';

/** The list a person reads, and the passwords of the apps they read it in. */
export function settingsRoutes(deps: AppDeps): Hono<OidcEnv> {
  const { store, config, following, clock } = deps;
  const { appPasswords } = store;
  const page = pageSender(config.signIn.issuer);
  const routes = new Hono<OidcEnv>();

  routes.get('/', (c) => showSettings(c, deps));

  routes.post('/app-passwords', async (c) => {
    const name = (await formText(c, 'name')).trim();
    if (name === '' || name.length > MAX_NAME_LENGTH)
      return showSettings(c, deps, { needsName: true });
    const password = newPassword();
    appPasswords.add(personOf(c), name, hashesOf(password), clock());
    const answer = page(c, newPasswordPage({ name, password }, appSignIn(c, config)));
    // Not even the browser keeps it, so going back later does not show it.
    c.header('Cache-Control', 'no-store');
    return answer;
  });

  routes.post('/app-passwords/:id{[0-9]+}/revoke', (c) => {
    appPasswords.revoke(personOf(c), Number(c.req.param('id')));
    return c.redirect('/settings#apps', 303);
  });

  routes.post('/unlink', (c) => unlinkList(c, following, '/settings'));

  return routes;
}

/** Shows the settings, or asks for the name of an app password again. */
async function showSettings(
  c: PersonContext,
  deps: AppDeps,
  { needsName = false } = {},
): Promise<Response> {
  const { store, config, signIn, opmlLists, syncs, clock } = deps;
  const { issuer } = config.signIn;
  const { opmlWompUrl, riverWompUrl } = config;
  const setup = store.setups.of(personOf(c));
  const { connection } = setup;
  const list = await linkedList(opmlLists, setup);
  const canConnect = !needsName && (!isComplete(connection) || isDisconnected(list));
  const connecting = canConnect && (await signIn.connectSilently(c));
  if (connecting) return connecting;
  await syncAfterConnecting(store, syncs, personOf(c));
  return pageSender(issuer)(
    c,
    settingsPage({
      list,
      river: setup.river,
      sync: setup.river && syncStatusOf(store, personOf(c), config),
      connection,
      apps: {
        ...appSignIn(c, config),
        passwords: store.appPasswords.of(personOf(c)),
        calendar: new Calendar(timeZoneOf(c), clock()),
        needsName,
      },
      notice: html`${unlinkNotice(c, riverWompUrl)} ${connectionNotice(c, connection, issuer)}`,
      opmlWompUrl,
      riverWompUrl,
      issuer,
    }),
    needsName ? 400 : 200,
  );
}

/** What a person types into an app to read there. */
function appSignIn(c: PersonContext, { signIn }: AppDeps['config']): AppSignIn {
  return {
    serverUrl: new URL(GOOGLE_READER_PATH, signIn.appUrl).href,
    // Any name works, because the password says whose it is. Apps ask for one.
    username: c.var.user.username ?? 'reader',
  };
}
