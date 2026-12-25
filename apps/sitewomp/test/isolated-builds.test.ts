import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, beforeEach, describe, it } from 'node:test';

import type { BuildResult } from '../src/builder/build-order.ts';
import { IsolatedBuilds } from '../src/builder/isolated-builds.ts';
import { BLOG, SITE_FILES, siteName, writeFiles } from './lab.ts';

/** The user of SiteWomp, which `node` is in the image. */
const SITEWOMP = 1000;
const OTHER = siteName('other');

/**
 * Runs only as root in a container, because these builds end every other process there. Run it with
 * `pnpm test:isolated`.
 */
describe('builds in a container of their own', { skip: process.env.BUILDER_ALONE !== '1' }, () => {
  let workspace: string;
  let builds: IsolatedBuilds;
  const own = (path: string) => execFileSync('chown', ['-R', `${SITEWOMP}:${SITEWOMP}`, path]);

  before(() => process.umask(0o022));

  beforeEach(async () => {
    // Not in /tmp, which is emptied after each build.
    workspace = mkdtempSync('/workspaces/');
    for (const site of [BLOG, OTHER]) writeFiles(join(workspace, site), SITE_FILES);
    writeFileSync(join(workspace, OTHER, 'draft.txt'), 'secret');
    own(workspace);
    builds = await IsolatedBuilds.open(workspace);
  });

  const build = (line: string, site = BLOG): Promise<BuildResult> =>
    builds.build({ site, build: line, output: '_site' });

  it('work, and leave the site to SiteWomp', async () => {
    const result = await build('npm run build');
    assert.equal(result.works, true, result.log);
    assert.equal(
      readFileSync(join(workspace, BLOG, '_site/index.html'), 'utf8'),
      'one\ntwo\nthree\n',
    );
    const strangers = execFileSync('find', [workspace, '!', '-uid', String(SITEWOMP)]);
    assert.equal(strangers.toString(), '');
  });

  it('can change every file of their site, also those that SiteWomp wrote', async () => {
    const result = await build('id -u && rm page.txt && echo new > extra/about/index.html');
    assert.equal(result.works, true, result.log);
    assert.match(result.log, /^1001$/m);
  });

  for (const [what, line] of [
    ['read a file of another site', `cat ../${OTHER}/draft.txt`],
    ['name the files of another site', `ls ../${OTHER}`],
    ['name the other sites', 'ls ..'],
    ['write to another site', `echo x > ../${OTHER}/draft.txt`],
    ['close another site to SiteWomp', `chmod 000 ../${OTHER}`],
    ['make a site', 'mkdir ../new'],
    ['see the settings of the builder', `cat /proc/${process.pid}/environ`],
    ['stop the builder', `kill -9 ${process.pid}`],
    ['become root', 'setpriv --reuid 0 true'],
  ] as const) {
    it(`cannot ${what}`, async () => {
      const result = await build(line);
      assert.equal(result.works, false, result.log);
      assert.match(result.log, /denied|not permitted/i);
      assert.equal(readFileSync(join(workspace, OTHER, 'draft.txt'), 'utf8'), 'secret');
    });
  }

  it('cannot reach another site through a link that they leave', async () => {
    await build(`ln -s ../${OTHER} link && ln -s ../${OTHER}/draft.txt file`);
    assert.equal(statSync(join(workspace, OTHER)).uid, SITEWOMP);
    const result = await build('cat file');
    assert.equal(result.works, false);
  });

  it('leave nothing running and nothing in the temporary folders', async () => {
    const late = join(workspace, BLOG, 'late');
    const result = await build(
      `(setsid sh -c 'sleep 1; touch ${late}' &) ; touch /tmp/left /dev/shm/left "$HOME/left"`,
    );
    assert.equal(result.works, true, result.log);
    const processes = readdirSync('/proc').filter((name) => /^\d+$/.test(name));
    const owners = processes.map((id) => statSync(`/proc/${id}`, { throwIfNoEntry: false })?.uid);
    assert.equal(owners.includes(1001), false);
    assert.deepEqual([...readdirSync('/tmp'), ...readdirSync('/dev/shm')], []);
    assert.equal(existsSync(late), false);
  });

  it('leave no shared memory, and nothing that is hard to delete', async () => {
    const deep = `node -e "const{mkdirSync}=fs;for(let i=0;i<60;i++){const d='d'.repeat(100);mkdirSync(d);process.chdir(d)}"`;
    const result = await build(
      `ipcmk --shmem 1000 --queue --semaphore 1 && touch /dev/mqueue/left && cd /tmp && ${deep}`,
    );
    assert.equal(result.works, true, result.log);
    assert.deepEqual([...readdirSync('/tmp'), ...readdirSync('/dev/mqueue')], []);
    for (const kind of ['shm', 'msg', 'sem']) {
      const lines = readFileSync(`/proc/sysvipc/${kind}`, 'utf8').trimEnd().split('\n');
      assert.equal(lines.length, 1, kind);
    }
  });

  it('are failures when the site ends the program that runs them', async () => {
    const result = await build('kill -9 $PPID');
    assert.equal(result.works, false);
    assert.equal(statSync(join(workspace, BLOG)).uid, SITEWOMP);
  });

  it('take back a site that a crash left to the build user', async () => {
    chownSync(join(workspace, OTHER), 1001, 1001);
    chmodSync(join(workspace, OTHER), 0o755);
    await IsolatedBuilds.open(workspace);
    const { uid, mode } = statSync(join(workspace, OTHER));
    assert.deepEqual([uid, mode & 0o777], [SITEWOMP, 0o700]);
  });

  it('leave the site to SiteWomp when it could not be handed over', async () => {
    const tools = mkdtempSync('/workspaces/tools-');
    const failing = `#!/bin/sh
case "$*" in *1001:1001*) for site; do :; done; /bin/chown 1001 "$site/page.txt"; exit 1;; esac
exec /bin/chown "$@"`;
    writeFileSync(join(tools, 'chown'), failing, { mode: 0o755 });
    const { PATH } = process.env;
    process.env.PATH = `${tools}:${PATH}`;
    try {
      await assert.rejects(build('true'));
    } finally {
      process.env.PATH = PATH;
    }
    const strangers = execFileSync('find', [workspace, '!', '-uid', String(SITEWOMP)]);
    assert.equal(strangers.toString(), '');
    assert.equal((await build('npm run build')).works, true);
  });

  it('close a site that was made since the last build', async () => {
    mkdirSync(join(workspace, 'new'));
    writeFileSync(join(workspace, 'new', 'page.txt'), 'x');
    own(join(workspace, 'new'));
    assert.equal((await build('cat ../new/page.txt')).works, false);
  });
});
