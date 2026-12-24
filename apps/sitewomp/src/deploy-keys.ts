import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';

import type { Folders } from './folders.ts';
import type { SiteName } from './site.ts';

const run = promisify(execFile);

/** The key that lets SiteWomp into the repository of one site, and into nothing else. */
export class DeployKeys {
  readonly #folders: Folders;

  constructor(folders: Folders) {
    this.#folders = folders;
  }

  async make(site: SiteName): Promise<void> {
    const key = this.#folders.key(site);
    await mkdir(dirname(key), { recursive: true, mode: 0o700 });
    await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `sitewomp ${site}`, '-f', key]);
  }

  /** The half that the owner adds to the repository. */
  async publicKey(site: SiteName): Promise<string> {
    return (await readFile(`${this.#folders.key(site)}.pub`, 'utf8')).trim();
  }

  /** The command that signs in with the key. It takes the first host key it sees, and keeps to it. */
  ssh(site: SiteName): string {
    const options = [
      'IdentitiesOnly=yes',
      'BatchMode=yes',
      'ConnectTimeout=15',
      'StrictHostKeyChecking=accept-new',
      `UserKnownHostsFile="${this.#folders.knownHosts()}"`,
    ];
    return ['ssh', '-F', '/dev/null', '-i', `"${this.#folders.key(site)}"`]
      .concat(options.flatMap((option) => ['-o', option]))
      .join(' ');
  }
}
