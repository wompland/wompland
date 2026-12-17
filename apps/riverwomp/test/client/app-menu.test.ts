// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pageLayout } from '../../src/ui/layout.ts';

const APPS = [
  { name: 'Account', url: 'https://auth.example/', logo: 'https://auth.example/favicon.svg' },
  { name: 'TubeWomp', url: 'https://tube.example/' },
];

/**
 * Loads the script on a page, with these answers from the sign-in routes. Any other
 * route answers `missing`: 401 when sign-in is on and no one is signed in.
 */
async function openPage(answers: Record<string, unknown>, missing = 401): Promise<void> {
  document.documentElement.innerHTML = String(await pageLayout({ title: 'Page' }, [] as never));
  vi.stubGlobal('fetch', async (path: string) => ({
    ok: path in answers,
    status: path in answers ? 200 : missing,
    json: async () => answers[path],
  }));
  await import('../../src/client/app-menu.ts');
  await new Promise((resolve) => setTimeout(resolve));
}

const button = () => document.querySelector<HTMLElement>('[popovertarget=app-menu]')!;
const menu = () => document.querySelector<HTMLElement>('#app-menu')!;
const signIn = () => document.querySelector<HTMLAnchorElement>('[data-app-menu=sign-in]')!;

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('the app menu', () => {
  it('lists each womp the person may use, and who they are', async () => {
    await openPage({ '/auth/me': { sub: 'x', name: 'Ada' }, '/auth/apps': { apps: APPS } });
    expect(button().hidden).toBe(false);
    const links = [...menu().querySelectorAll('a')];
    expect(links.map((link) => link.href)).toEqual(APPS.map((app) => app.url));
    expect(links[0]?.querySelector('img')?.src).toBe(APPS[0]?.logo);
    expect(links[1]?.textContent).toBe('TTubeWomp');
    expect(menu().textContent).toContain('Ada');
    expect(menu().querySelector('form')?.getAttribute('action')).toBe('/auth/logout');
  });

  it('still offers a way out when the apps do not load', async () => {
    await openPage({ '/auth/me': { sub: 'x' } });
    expect(button().hidden).toBe(false);
    expect(menu().querySelector('ul')?.hidden).toBe(true);
    expect(menu().textContent).toContain('Signed in');
  });

  it('shows instead of the way to sign in, for someone signed in', async () => {
    await openPage({ '/auth/me': { sub: 'x', name: 'Ada' } });
    expect(button().hidden).toBe(false);
    expect(signIn().hidden).toBe(true);
  });

  it('stays hidden when no one is signed in', async () => {
    await openPage({});
    expect(button().hidden).toBe(true);
  });
});

describe('the way to sign in', () => {
  it('signs in and comes back to this page, for someone not signed in', async () => {
    history.replaceState(null, '', '/r/ada/news/?view=all');
    await openPage({});
    expect(signIn().hidden).toBe(false);
    expect(signIn().getAttribute('href')).toBe(
      `/auth/login?return_to=${encodeURIComponent('/r/ada/news/?view=all')}`,
    );
  });

  it('stays hidden when RiverWomp has no sign-in', async () => {
    await openPage({}, 404);
    expect(signIn().hidden).toBe(true);
    expect(button().hidden).toBe(true);
  });
});
