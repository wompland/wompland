import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { html } from 'hono/html';

import { formField } from './form-field.ts';

async function rendered(error?: string): Promise<string> {
  const control = (attributes: unknown) => html`<input ${attributes} />`;
  return String(
    await formField({ name: 'url', label: 'Address', hint: 'Of a feed.', error, control }),
  );
}

describe('formField', () => {
  it('ties the label and the hint to the control', async () => {
    const text = await rendered();
    assert.match(text, /<label class="caps-label" for="url">Address</);
    assert.match(text, /<input id="url" name="url" aria-describedby="url-hint"/);
    assert.match(text, /id="url-hint">Of a feed\./);
    assert.doesNotMatch(text, /aria-invalid|autofocus/);
  });

  it('says what is wrong, and takes the person there', async () => {
    const text = await rendered('Not an address.');
    assert.match(text, /aria-describedby="url-error url-hint"\s+aria-invalid="true" autofocus/);
    assert.match(text, /id="url-error">Not an address\./);
  });
});
