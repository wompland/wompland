import { describe, expect, it } from 'vitest';

import { flattenList } from '../../src/parse/includes.ts';
import { parseOpml } from '../../src/parse/opml.ts';

const LIST = 'https://list.example/list.opml';
const INC = 'https://inc.example/inc.opml';
const feed = (name: string) => `<outline text="${name}" xmlUrl="https://f.example/${name}"/>`;
const folder = (title: string, ...inside: string[]) =>
  `<outline text="${title}">${inside.join('')}</outline>`;
const include = (attributes = '', url = INC) =>
  `<outline type="include" url="${url}" ${attributes}/>`;
const doc = (body: string, title = 'Included') =>
  `<opml version="2.0"><head><title>${title}</title></head><body>${body}</body></opml>`;

/** The titles of each feed's folders, by feed name. */
async function foldersIn(body: string, documents: Record<string, string> = {}) {
  const { outlines } = await flattenList({ url: LIST, opml: parseOpml(doc(body)) }, async (url) =>
    documents[url] === undefined ? null : parseOpml(documents[url]),
  );
  return Object.fromEntries(
    outlines.map(({ title, folders = [] }) => [title, folders.map((f) => f.title)]),
  );
}

describe('a list’s folders', () => {
  it('are its titled top-level outlines, holding everything beneath them', async () => {
    const body = feed('a') + folder('Tech', feed('b'), folder('Deeper', feed('c')));
    expect(await foldersIn(body)).toEqual({ a: [], b: ['Tech'], c: ['Tech'] });
  });

  it('do not include an untitled wrapper, whose own outlines count as top-level', async () => {
    const wrapped = feed('a') + folder('Tech', feed('b')) + include('text="Friends"');
    expect(await foldersIn(folder(' ', wrapped), { [INC]: doc(feed('c')) })).toEqual({
      a: [],
      b: ['Tech'],
      c: ['Friends'],
    });
  });

  it('do not include a feed or a web link that has outlines beneath it', async () => {
    const body =
      `<outline text="Blog" xmlUrl="https://f.example/x">${feed('a')}</outline>` +
      `<outline text="Site" type="link" url="https://s.example/">${feed('b')}</outline>`;
    expect(await foldersIn(body)).toEqual({ Blog: [], a: [], b: [] });
  });

  it('are one when they have the same title', async () => {
    const body = folder('Tech', feed('a')) + folder('News', feed('b')) + folder('Tech', feed('c'));
    expect(await foldersIn(body)).toEqual({ a: ['Tech'], b: ['News'], c: ['Tech'] });
  });

  it('all have a feed that each of them names, which is listed once', async () => {
    const body = folder('Tech', feed('a')) + folder('News', feed('a'), feed('a'));
    expect(await foldersIn(body)).toEqual({ a: ['Tech', 'News'] });
  });

  it('have plain titles on one line, cut when they are long', async () => {
    const titles = Object.values(
      await foldersIn(
        folder('R&amp;D &lt;b&gt;now&lt;/b&gt;&#10; and then', feed('a')) +
          folder('x'.repeat(5_000), feed('b')) +
          folder('half &#xD83D; pair', feed('c')),
      ),
    ).flat();
    expect(titles.slice(0, 2)).toEqual(['R&D now and then', `${'x'.repeat(200)}…`]);
    expect(() => encodeURIComponent(titles[2]!)).not.toThrow();
  });
});

describe('an included list', () => {
  const inside = doc(feed('b') + folder('Inner', feed('c')) + include('text="More"', `${INC}?2`));
  const documents = { [INC]: inside, [`${INC}?2`]: doc(feed('d')) };

  it('is one folder with everything it brings in, whatever folders it has inside', async () => {
    expect(await foldersIn(include('text="Friends"'), documents)).toEqual({
      b: ['Friends'],
      c: ['Friends'],
      d: ['Friends'],
    });
  });

  it('is part of the folder it is in', async () => {
    expect(await foldersIn(folder('Tech', include('text="Friends"')), documents)).toEqual({
      b: ['Tech'],
      c: ['Tech'],
      d: ['Tech'],
    });
  });

  it('is part of the folder that has its title', async () => {
    const body = folder('Friends', feed('a')) + include('text="Friends"');
    expect(await foldersIn(body, { [INC]: doc(feed('b')) })).toEqual({
      a: ['Friends'],
      b: ['Friends'],
    });
  });

  it('is titled by its document, or else its host, when it has no title', async () => {
    expect(await foldersIn(include(), { [INC]: doc(feed('a'), 'My &amp; yours') })).toEqual({
      a: ['My & yours'],
    });
    expect(await foldersIn(include(), { [INC]: doc(feed('a'), '') })).toEqual({
      a: ['inc.example'],
    });
  });

  it('is in every folder that includes it, and is loaded once', async () => {
    const loads: string[] = [];
    const opml = parseOpml(doc(folder('Tech', include()) + include('text="Friends"') + include()));
    const { outlines } = await flattenList({ url: LIST, opml }, async (url) => {
      loads.push(url);
      return parseOpml(doc(feed('a') + include()));
    });
    expect(outlines.map((o) => o.folders?.map((f) => f.title))).toEqual([
      ['Tech', 'Friends', 'Included'],
    ]);
    expect(loads).toEqual([INC]);
  });
});
