// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

document.body.innerHTML = `<details data-folder-menu>
  <summary>All folders</summary><a href="#x">One</a></details><p>Post</p>`;
const menu = document.querySelector('details')!;
const link = document.querySelector('a')!;
const press = (key: string) =>
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

beforeAll(() => import('../../src/client/folder-menu.ts'));
beforeEach(() => {
  menu.open = true;
});

describe('the open folder menu', () => {
  it('closes on Escape and gives the focus back to its button', () => {
    link.focus();
    press('a');
    expect(menu.open).toBe(true);
    press('Escape');
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(document.querySelector('summary'));
  });

  it('closes on a click outside it, but not on one inside', () => {
    menu.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(menu.open).toBe(true);
    document.querySelector('p')!.click();
    expect(menu.open).toBe(false);
  });
});
