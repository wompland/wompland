import { Hono } from 'hono';
import { replaceKeysPage } from '../ui/keys.ts';
import type { AdminEnv } from './admin-form.ts';
import type { SigningKeys } from './keys.ts';

export function adminKeyRoutes(keys: SigningKeys): Hono<AdminEnv> {
  const routes = new Hono<AdminEnv>();

  routes.post('/rotate', async (c) => {
    await keys.rotate();
    return c.redirect('/admin#keys');
  });

  routes.get('/replace', (c) => c.html(replaceKeysPage(c.var.session.user)));

  routes.post('/replace', async (c) => {
    await keys.replaceNow();
    return c.redirect('/admin#keys');
  });

  return routes;
}
