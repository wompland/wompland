import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { parseRepository, parseSiteName, personIdOf, remoteOf } from '../site.ts';
import { newSitePage, type NewSiteErrors } from '../ui/new-site.ts';
import { sitesPage } from '../ui/sites.ts';
import { formText } from './form-text.ts';
import { pageSender } from './own-site.ts';
import type { SiteRoutesDeps } from './site-routes.ts';

/** Shows a person their sites, and adds one. */
export function siteListRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const { sites, registry, live, publisher, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const routes = new Hono<OidcEnv>();

  routes.get('/', (c) => {
    const mine = sites.of(personIdOf(c.var.user.sub));
    const shown = mine.map((site) => ({
      site,
      address: live.addressOf(site.name),
      isBusy: publisher.isBusy(site),
    }));
    return page(c, sitesPage(shown));
  });

  routes.get('/new', (c) => page(c, newSitePage({ name: '', repository: '', errors: {} })));

  routes.post('/new', async (c) => {
    const typed = { name: await formText(c, 'name'), repository: await formText(c, 'repository') };
    const name = parseSiteName(typed.name.trim());
    const repository = parseRepository(typed.repository);
    if (name === undefined || repository === undefined) {
      const errors: NewSiteErrors = {
        ...(name === undefined && {
          name: 'Use up to 40 lowercase letters, digits and single hyphens.',
        }),
        ...(repository === undefined && {
          repository: 'Use the address of a repository on GitHub.',
        }),
      };
      return page(c, newSitePage({ ...typed, errors }), 400);
    }
    const owner = personIdOf(c.var.user.sub);
    if (!(await registry.add({ name, owner, remote: remoteOf(repository) }))) {
      const errors = { name: 'Another site has this name.' };
      return page(c, newSitePage({ ...typed, errors }), 409);
    }
    return c.redirect(`/sites/${name}`, 303);
  });

  return routes;
}
