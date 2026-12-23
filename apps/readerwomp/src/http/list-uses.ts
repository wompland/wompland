import type { ListUse, Url } from '@wompland/domain';
import { Hono } from 'hono';

import { personId } from '../person.ts';
import type { AppDeps } from './app.ts';

/** Which OpmlWomp list a person reads here, so that OpmlWomp can link to ReaderWomp. */
export function listUseRoutes({
  store,
  config,
  signIn,
}: Pick<AppDeps, 'store' | 'config' | 'signIn'>): Hono {
  const mayRead = signIn.requirePersonToken('readerwomp.list-uses.read');
  return new Hono().get('/shared/list-uses', mayRead, (c) => {
    c.header('Cache-Control', 'no-store');
    const { listId } = store.setups.of(personId(c.var.caller.sub));
    const url = `${config.signIn.appUrl}/` as Url;
    const uses: ListUse[] = listId === undefined ? [] : [{ url, list: { id: listId } }];
    return c.json({ uses });
  });
}
