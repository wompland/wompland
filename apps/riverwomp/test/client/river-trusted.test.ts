// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SERVER = 'https://river.example/';
const OPML = 'https://lists.example/river.opml';
const BODY = '<div class="divTitle"><a href="https://a.example/">Hi</a></div>';

/** A fresh copy of river-api.js, which keeps its policy for the life of the page. */
const load = () => import('../../public/client/river-api.js');

/** The element each body the server sends ends up in. */
async function shown(...bodies: string[]): Promise<HTMLElement[]> {
  const sections = [{ feedUrl: 'f', items: bodies.map((body, id) => ({ id, body })) }];
  const json = async () => ({ feeds: {}, sections });
  vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json }));
  const { fetchRiver } = await load();
  const [section] = await fetchRiver(SERVER, OPML, new AbortController().signal);
  return section!.items.map((item) => {
    const target = document.createElement('div');
    item.body.put(target);
    return target;
  });
}

function trustedTypes(): { created: string[]; names: string[] } {
  const log = { created: [] as string[], names: [] as string[] };
  vi.stubGlobal('trustedTypes', {
    createPolicy: (name: string, rules: { createHTML: (html: string) => string }) => {
      log.names.push(name);
      return {
        createHTML: (html: string) => {
          log.created.push(html);
          return rules.createHTML(html);
        },
      };
    },
  });
  return log;
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('a body from River’s server', () => {
  it('goes in as markup where the browser has no Trusted Types', async () => {
    const [target] = await shown(BODY);
    expect(target!.innerHTML).toBe(BODY);
  });

  it('goes through one policy named river where it has them', async () => {
    const log = trustedTypes();
    const targets = await shown(BODY, BODY);
    expect(log.names).toEqual(['river']);
    expect(log.created).toEqual([BODY, BODY]);
    expect(targets.map((target) => target.innerHTML)).toEqual([BODY, BODY]);
  });

  it('shows as text where the page refuses the policy', async () => {
    vi.stubGlobal('trustedTypes', {
      createPolicy: () => {
        throw new TypeError('Policy "river" disallowed.');
      },
    });
    const [target] = await shown(BODY);
    expect(target!.children).toHaveLength(0);
    expect(target!.textContent).toBe('Hi');
  });

  it.each([
    ['a script', '<p>Hi</p><script>alert(1)</script>'],
    ['a handler', '<img src="https://x.example/p.png" onerror="alert(1)">Hi'],
    ['a handler after a slash', '<img src="x"/onerror=alert(1)>Hi'],
    ['a handler after a quoted >', '<img alt=">" src=x onerror=alert(1)>Hi'],
    ['a javascript: link', '<a href=" javascript:alert(1)">Hi</a>'],
    ['an encoded javascript: link', '<a href="javascript&#58;alert(1)">Hi</a>'],
    ['an SVG link', '<svg><a xlink:href="javascript:alert(1)"><text>Hi</text></a></svg>'],
    ['a form', '<form action="javascript:alert(1)"><button>Hi</button></form>'],
    [
      'an SVG animation that sets a link',
      '<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>Hi</text></a></svg>',
    ],
    ['a frame', '<iframe src="https://x.example/"></iframe>Hi'],
  ])('shows as text when it holds %s, which River’s server never sends', async (_, body) => {
    for (const withPolicy of [false, true]) {
      vi.resetModules();
      if (withPolicy) trustedTypes();
      const [target] = await shown(body);
      expect(target!.children).toHaveLength(0);
      expect(target!.textContent).toContain('Hi');
    }
  });

  it.each([
    [
      'prose that mentions them',
      '<p>Set onclick = run, or type javascript: in a &lt;script&gt; tag.</p>',
    ],
    [
      'a link whose query mentions javascript:',
      '<a href="https://ok.example/?next=javascript:void(0)">Hi</a>',
    ],
    [
      'alt text that reads like a handler',
      '<img alt="page one=two" src="https://x.example/p.png">',
    ],
    ['a title that holds a tag', '<a title="<script>" href="https://ok.example/">Hi</a>'],
  ])('keeps %s, which the server’s allowlist passes', async (_, body) => {
    for (const withPolicy of [false, true]) {
      vi.resetModules();
      if (withPolicy) trustedTypes();
      const [target] = await shown(body);
      expect(target!.innerHTML).toBe(body);
    }
  });
});

describe('the river policy', () => {
  it('is not handed to other scripts as a way to write markup', async () => {
    trustedTypes();
    const api = await load();
    expect(Object.keys(api).sort()).toEqual(['POLICY_NAME', 'ServerBody', 'fetchRiver']);
    expect(() => new api.ServerBody(Symbol('fetchRiver'), '<b>x</b>')).toThrow(TypeError);
    const [target] = await shown(BODY);
    expect(target!.innerHTML).toBe(BODY);
  });

  it('makes a body only from what fetchRiver received', async () => {
    const sections = [{ feedUrl: 'f', items: [{ id: 1, body: BODY }] }];
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ feeds: {}, sections }),
    }));
    const { fetchRiver } = await load();
    const [section] = await fetchRiver(SERVER, OPML, new AbortController().signal);
    const made = section!.items[0]!.body;
    const Maker = made.constructor as new (maker: symbol, html: string) => unknown;
    expect(() => new Maker(Symbol('fetchRiver'), '<img src=x onerror=alert(1)>')).toThrow(
      'Only fetchRiver makes a ServerBody.',
    );
  });
});
