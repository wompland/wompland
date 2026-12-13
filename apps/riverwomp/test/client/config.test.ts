// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { readConfig } from '../../public/client/config.js';

const MODULE = 'https://river.example/static/client/river-blogroll.js';
const OPML = 'https://lists.example/list.opml';

function configFor(attrs: Record<string, string>) {
  const element = document.createElement('river-blogroll');
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  return readConfig(element, MODULE);
}

describe('an embedded blogroll’s attributes', () => {
  it('default to the server the module came from, and its socket', () => {
    expect(configFor({ opml: OPML })).toEqual({
      opml: OPML,
      server: 'https://river.example/',
      socket: 'wss://river.example/_ws/',
      maxTitleLength: 60,
    });
  });

  it('take a server, with or without a trailing slash, and derive its socket', () => {
    const config = configFor({ opml: OPML, server: 'http://localhost:3000/river' });
    expect(config).toMatchObject({
      server: 'http://localhost:3000/river/',
      socket: 'ws://localhost:3000/_ws/',
    });
  });

  it('take an explicit socket and title length', () => {
    const attrs = {
      opml: OPML,
      socket: 'wss://ws.example/_ws/',
      'max-title-length': '40',
    };
    expect(configFor(attrs)).toMatchObject({
      socket: 'wss://ws.example/_ws/',
      maxTitleLength: 40,
    });
  });

  it.each([
    [{}, /opml attribute/],
    [{ opml: OPML, server: 'javascript:alert(1)' }, /server attribute/],
    [{ opml: OPML, server: 'not a url' }, /server attribute/],
    [{ opml: OPML, socket: 'https://river.example/_ws/' }, /socket attribute/],
  ])('refuse %j with a message', (attrs, message) => {
    expect(configFor(attrs)).toMatch(message);
  });
});
