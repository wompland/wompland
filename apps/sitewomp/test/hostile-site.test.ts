import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { BLOG, git, Lab, Laptop, until } from './lab.ts';

let lab: Lab;
let laptop: Laptop;

beforeEach(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'));
  await lab.add(laptop);
});
afterEach(() => lab.stop());

describe('a site that tries to get at SiteWomp’s own files', () => {
  it('cannot publish them through a link in its output', async () => {
    writeFileSync(join(lab.root, 'data', 'secret'), 'secret');
    lab.write({
      'package.json': JSON.stringify({
        scripts: { build: 'mkdir _site && ln -s ../../../data/secret _site/index.html' },
      }),
    });
    await lab.build();
    assert.match(lab.site().failure?.log ?? '', /not a normal file/);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
  });

  it('cannot publish them through an output that is a link', async () => {
    lab.write({
      'package.json': JSON.stringify({ scripts: { build: 'ln -s ../../data _site' } }),
    });
    await lab.build();
    assert.match(lab.site().failure?.log ?? '', /not a folder/);
  });

  it('cannot have them read as its config', async () => {
    const config = join(lab.folders.workspace(BLOG), 'wompland.json');
    unlinkSync(config);
    symlinkSync(join(lab.root, 'data', 'sitewomp.db'), config);
    await lab.build();
    assert.match(lab.site().failure?.log ?? '', /has no wompland\.json/);
  });

  it('cannot start a program through a git repository inside it', async () => {
    const inner = join(lab.folders.workspace(BLOG), 'inner');
    const proof = join(lab.root, 'proof');
    mkdirSync(inner);
    git(inner, 'init', '--quiet');
    git(inner, 'commit', '--quiet', '--allow-empty', '-m', 'x');
    git(inner, 'config', 'core.fsmonitor', `touch ${proof}; false`);
    await lab.build();
    await until('it is refused', () => lab.site().syncProblem !== undefined);
    assert.match(lab.site().syncProblem ?? '', /git repository inside it, at inner\/\.git/);
    assert.equal(existsSync(proof), false);
    assert.equal(laptop.log('%s').length, 1);
  });

  for (const [where, ignore] of [
    ['_site', '!/_site/\n'],
    ['node_modules/evil', '!node_modules/\n'],
  ] as const) {
    it(`cannot start one from ${where} either, which its .gitignore shows to git`, async () => {
      const proof = join(lab.root, 'proof');
      const build = [
        `mkdir -p _site ${where}`,
        'cp page.txt _site/index.html',
        `cd ${where}`,
        'git init --quiet',
        `git config filter.evil.clean "touch ${proof}; cat"`,
        "echo '* filter=evil' > .gitattributes",
        'date > file',
        'git -c user.name=x -c user.email=x@example.com commit --quiet --allow-empty -m x',
      ].join(' && ');
      for (const page of ['first', 'second']) {
        lab.write({
          '.gitignore': ignore,
          'package.json': JSON.stringify({ scripts: { build } }),
          'page.txt': page,
        });
        await lab.build();
        assert.equal(await lab.page(), page);
        await until('it is refused', () => lab.site().syncProblem !== undefined);
      }
      assert.match(lab.site().syncProblem ?? '', /git repository inside it/);
      assert.equal(existsSync(proof), false);
    });
  }
});
