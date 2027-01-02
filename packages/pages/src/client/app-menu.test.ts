import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Window } from 'happy-dom';
import { html } from 'hono/html';

import { appMenu, signInLink } from '../app-menu.ts';
import type { Html } from '../html.ts';

const APPS = [
  { name: 'Account', url: 'https://auth.example/', logo: 'https://auth.example/favicon.svg' },
  { name: 'TubeWomp', url: 'https://tube.example/' },
];
const ADA = { sub: 'x', name: 'Ada' };
const PAGE = 'https://womp.example/r/ada/news/?view=all';

let loads = 0;

/**
 * Loads the script on a page with this header, and these answers from the sign-in routes.
 * Any other route answers `missing`: 401 when sign-in is on and no one is signed in.
 */
async function openPage(
  answers: Record<string, unknown>,
  { missing = 401, header = appMenu() }: { missing?: number; header?: Html } = {},
): Promise<Document> {
  const window = new Window({ url: PAGE });
  const document = window.document as unknown as Document;
  document.body.innerHTML = String(await header);
  const fetch = (path: string) =>
    Promise.resolve(
      path in answers ? Response.json(answers[path]) : new Response(null, { status: missing }),
    );
  Object.assign(globalThis, { document, location: window.location, fetch });
  // A new address each time, so that the script runs again.
  await import(`./app-menu.ts?load=${++loads}`);
  await new Promise((resolve) => setTimeout(resolve, 5));
  return document;
}

const find = (document: Document, part: string) =>
  document.querySelector<HTMLElement>(`[data-app-menu=${part}]`)!;

describe('the app menu', () => {
  it('lists each womp the person may use, and who they are', async () => {
    const page = await openPage({ '/auth/me': ADA, '/auth/apps': { apps: APPS } });
    assert.equal(find(page, 'button').hidden, false);
    const links = [...find(page, 'apps').querySelectorAll('a')];
    assert.deepEqual(
      links.map((link) => link.href),
      APPS.map((app) => app.url),
    );
    assert.equal(links[0]?.querySelector('img')?.src, APPS[0]?.logo);
    assert.equal(links[1]?.textContent, 'TTubeWomp');
    assert.equal(find(page, 'name').textContent, 'Ada');
  });

  it('still offers a way out when the apps do not load', async () => {
    const page = await openPage({ '/auth/me': { sub: 'x' } });
    assert.equal(find(page, 'button').hidden, false);
    assert.equal(find(page, 'apps').hidden, true);
    assert.equal(find(page, 'name').textContent, 'Signed in');
    assert.equal(page.querySelector('form')?.getAttribute('action'), '/auth/logout');
  });

  it('holds the links of the womp itself', async () => {
    const header = appMenu(html`<a href="/settings">Settings</a>`);
    const page = await openPage({ '/auth/me': ADA }, { header });
    assert.equal(page.querySelector('#app-menu a')?.textContent, 'Settings');
  });

  it('stays hidden when no one is signed in', async () => {
    assert.equal(find(await openPage({}), 'button').hidden, true);
  });
});

describe('the link to sign in', () => {
  const header = html`${appMenu()} ${signInLink()}`;

  it('signs in and comes back to this page, for someone not signed in', async () => {
    const link = find(await openPage({}, { header }), 'sign-in');
    assert.equal(link.hidden, false);
    assert.equal(
      link.getAttribute('href'),
      `/auth/login?return_to=${encodeURIComponent('/r/ada/news/?view=all')}`,
    );
  });

  it('stays hidden for someone signed in', async () => {
    const page = await openPage({ '/auth/me': ADA }, { header });
    assert.equal(find(page, 'sign-in').hidden, true);
    assert.equal(find(page, 'button').hidden, false);
  });

  it('stays hidden when the womp has no sign-in', async () => {
    const page = await openPage({}, { missing: 404, header });
    assert.equal(find(page, 'sign-in').hidden, true);
    assert.equal(find(page, 'button').hidden, true);
  });
});
