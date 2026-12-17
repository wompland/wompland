// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CODE = '<river-river opml="https://example.com/list.opml"></river-river>';

async function openPage(writeText: (text: string) => Promise<void>): Promise<void> {
  document.body.innerHTML = `<div data-copyable><pre><code></code></pre></div><pre id="other">x</pre>`;
  document.querySelector('code')!.textContent = CODE;
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await import('../../src/client/copy-code.ts');
}

const copyButton = () => document.querySelector<HTMLButtonElement>('[data-copyable] button')!;
const status = () => document.querySelector('[role=status]')?.textContent;
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('copying code', () => {
  it('gives only code in a copyable region a Copy button', async () => {
    await openPage(async () => {});
    expect([...document.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Copy']);
  });

  it('puts the code on the clipboard and says so', async () => {
    const writeText = vi.fn(async () => {});
    await openPage(writeText);
    copyButton().click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(status()).toBe('Copied');
  });

  it('selects the code for the reader when the clipboard refuses', async () => {
    await openPage(() => Promise.reject(new Error('NotAllowedError')));
    copyButton().click();
    await settle();
    expect(getSelection()?.toString()).toBe(CODE);
    expect(status()).toContain('Selected');
  });
});
