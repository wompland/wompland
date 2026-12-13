// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { managementLayout } from '../../src/ui/layout.ts';

const APPS = [
  { name: 'Account', url: 'https://auth.example/', logo: 'https://auth.example/favicon.svg' },
  { name: 'TubeWomp', url: 'https://tube.example/' },
];

/** Loads the script on a page, with these answers from the sign-in routes. */
async function openPage(answers: Record<string, unknown>): Promise<void> {
  document.documentElement.innerHTML = String(await managementLayout('Page', [] as never));
  vi.stubGlobal('fetch', async (path: string) => ({
    ok: path in answers,
    json: async () => answers[path],
  }));
  await import('../../src/client/app-menu.ts');
  await new Promise((resolve) => setTimeout(resolve));
}

const button = () => document.querySelector<HTMLElement>('[popovertarget=app-menu]')!;
const menu = () => document.querySelector<HTMLElement>('#app-menu')!;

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

  it('stays hidden when no one is signed in', async () => {
    await openPage({});
    expect(button().hidden).toBe(true);
  });
});
