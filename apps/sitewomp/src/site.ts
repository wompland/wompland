declare const siteName: unique symbol;
/** A name that is safe as a folder and as a part of a host name. No two sites share one. */
export type SiteName = string & { [siteName]: true };

declare const releaseId: unique symbol;
export type ReleaseId = string & { [releaseId]: true };

declare const personId: unique symbol;
/** An AuthWomp account id. */
export type PersonId = string & { [personId]: true };
export const personIdOf = (sub: string) => sub as PersonId;

export interface Site {
  name: SiteName;
  owner: PersonId;
  /** What the owner is called, as of their last visit to the admin. */
  ownerName: string | undefined;
  /** Where git gets and sends the files, such as `git@github.com:ada/blog.git`. */
  remote: string;
  /** When the workspace last changed, in milliseconds since 1970. Later saves have later times. */
  savedAt: number;
  /** The `savedAt` that the last finished build started from, whether it failed or not. */
  builtAt: number;
  /** What visitors see. Undefined until the first build works. */
  liveRelease: ReleaseId | undefined;
  /** How long the last save that went live took to do so. */
  tookMs: number | undefined;
  /** Undefined when the last build worked. */
  failure: BuildFailure | undefined;
  /** Who made the changes that no commit has yet. */
  uncommittedBy: string[];
  /** Why the site and its repository could not be made equal the last time. */
  syncProblem: string | undefined;
}

export interface BuildFailure {
  log: string;
  at: number;
}

const MAX_NAME_LENGTH = 40;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED = ['www'];

export function parseSiteName(text: string): SiteName | undefined {
  const isUsable = NAME.test(text) && text.length <= MAX_NAME_LENGTH && !RESERVED.includes(text);
  return isUsable ? (text as SiteName) : undefined;
}

export interface Repository {
  owner: string;
  name: string;
}

const GITHUB = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

/** Reads the address of a repository on GitHub, as its page or its **Code** button gives it. */
export function parseRepository(text: string): Repository | undefined {
  const [, owner, name] = GITHUB.exec(text.trim()) ?? [];
  return owner === undefined || name === undefined ? undefined : { owner, name };
}

/** Such as `ada/blog`. */
export const githubNameOf = ({ remote }: Pick<Site, 'remote'>) =>
  /^git@github\.com:(.+)\.git$/.exec(remote)?.[1] ?? '';

export const remoteOf = ({ owner, name }: Repository) => `git@github.com:${owner}/${name}.git`;
