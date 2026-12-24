# SiteWomp architecture

**Status: design. Nothing here is built yet.**

SiteWomp hosts static websites and edits them. Each site is a folder of files with
a build command, such as an Eleventy site. When someone saves a change, SiteWomp
builds the site and puts it live. After that, it records the change in git.

The first site is bonnieshell.com.

## What it is for

A save should be live in a few seconds. On Netlify, the same change means a commit,
a push and a wait of more than a minute.

These rules keep SiteWomp fast:

1. **Nothing between a save and the live site waits for another service.** GitHub
   can be down and a save still goes live.
2. **The files on the server are the live source.** Git is their history and
   backup.
3. **The builder keeps running.** A build starts no container, clones nothing and
   installs packages only when `package-lock.json` changed.
4. **A failed build changes nothing that visitors see.**
5. **The admin shows how long each save took to go live,** so that a slowdown gets
   noticed.

One more rule keeps it small: **a feature goes in only when a site that is already
on SiteWomp needs it.** [What is left out](#what-is-left-out) lists the ideas that
wait for that.

## From a save to a live site

1. The save is written to the site's workspace, and the site is marked as needing a
   build.
2. The builder empties the output folder and runs the site's build command.
3. SiteWomp copies the output into a new release folder.
4. SiteWomp points the site at that release. **The change is live.**
5. In the background, SiteWomp commits the change and pushes it.

Builds run one at a time, because web01 has one CPU. A save during a build does not
start a second one. It marks the site again, and one more build follows with
everything saved by then. Ten quick saves make at most two builds.

```ts
/** One row per site. The build loop takes sites whose `savedAt` is newer than `builtAt`. */
interface SiteState {
  /** When the workspace last changed. Set before the files are written. */
  savedAt: number;
  /** The `savedAt` that the last finished build started from, whether it failed or not. */
  builtAt: number;
  /** What visitors see. Undefined until the first build works. */
  liveRelease?: ReleaseId;
  /** Undefined when the last build worked. */
  failure?: { log: string; at: number };
}
```

A restart needs no special recovery. The build loop finds every site whose last save
has no finished build, and each push sends whatever is not on the remote yet.

### Why every build is a full build

Eleventy can rebuild only what changed. We measured it on a copy of
[11ty-mdweb](https://github.com/geekitycom/11ty-mdweb) (Eleventy 3.1.8) with about
500 posts, on a Mac, by editing the text of one post:

| Way to build                  | Time      | Files with the edit that were updated |
| ----------------------------- | --------- | ------------------------------------- |
| Full build, new process       | 0.9 s     | All                                   |
| Eleventy left running         | 0.6-0.7 s | 10 of 10                              |
| Left running, `--incremental` | 0.4 s     | 1 of 10                               |

The incremental build left the other nine files out of date. Leaving Eleventy running
is correct, but it saved about 0.3 s and held about 460 MB of memory for one site.

A build into a folder that is not empty also leaves the pages of deleted posts online,
so the output folder is emptied first.

On web01, full builds in a container with a 550 MB limit took:

| Site                    | Time      |
| ----------------------- | --------- |
| 11ty-mdweb as it comes  | 1.6-2.0 s |
| The same with 500 posts | 6.1-7.7 s |

bonnieshell.com has 55 pages. If a large site ever makes this too slow, the build step
is the one thing to replace.

## Two containers

A build runs code from the site and from its npm packages. That code must not reach
SiteWomp's secrets or change another site's live pages. So SiteWomp runs as two
containers from one image:

|              | `sitewomp`                                      | `builder`                |
| ------------ | ----------------------------------------------- | ------------------------ |
| Does         | Admin, MCP, git, serves every site              | Runs `npm ci` and builds |
| Has          | Database, sign-in key, deploy keys, access keys | No secrets               |
| Mounts       | `/data` and `/workspace`                        | `/workspace`             |
| Networks     | Its own with the builder, and `telemetry`       | Its own with `sitewomp`  |
| Memory limit | 256 MB                                          | 550 MB                   |

The builder has one job behind a small HTTP API: build this site, and send back the log
and the result. It stops a build after two minutes and ends every process that the build
started before it answers.

```
/data                        sitewomp only
  sitewomp.db
  sitewomp.db.sign-in.json
  git/<site>.git             the site's git folder
  keys/<site>                its deploy key
  releases/<site>/<release>  what visitors get
/workspace                   both containers
  <site>/                    the site's files, node_modules and caches
```

- **The git folder is outside the workspace.** Git runs programs that its folder names,
  such as hooks. A build that could write there could run code next to the deploy keys.
  The cost is that a build cannot ask git for dates or authors.
- **Releases are outside the workspace,** so a build cannot change what is live.
- **SiteWomp does not follow symbolic links out of a site's workspace** when it reads,
  writes or copies files. Otherwise a build could publish a file from `/data`.
- **Caches survive between builds,** because only the output folder is emptied. A site
  that resizes images writes them to an ignored folder such as `.cache` and copies them
  to the output.

**The limit of this.** All sites share one builder, so the build of one site can change
the workspace of another. That is acceptable while one person owns every site. Before
anyone else can add a site, each site needs a builder of its own.

## Serving sites

One port serves everything. The host name says what to answer:

- The host of `APP_URL` gets the admin and MCP.
- A site's domain gets that site's live release.
- Any other host gets 404.

Every site has an address on `womp.land`, such as `bonnieshell.womp.land`, and can have
domains of its own. One of a site's addresses is the main one, and the others redirect
to it. Sites are on `womp.land` and not on `wompland.com`, so that the scripts of a site
never run on the domain where people sign in.

`/about/` answers with `about/index.html`, and `/about` redirects to `/about/`. A path
with no file gets the site's `404.html` with status 404. The live release of each site is
kept in memory, so a switch is one assignment and no request sees half of a release.

### Caddy

Caddy needs one block for all sites, and a new site needs no change there:

```
{
	on_demand_tls {
		ask http://127.0.0.1:8794/domain-check
	}
}

site.wompland.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8794
}

https:// {
	tls {
		on_demand
	}
	encode zstd gzip
	reverse_proxy 127.0.0.1:8794
}
```

The first time someone visits a domain, Caddy asks `/domain-check` whether it is a site
here. SiteWomp answers 200 or 404 from memory. Only a 200 lets Caddy get a certificate.

The named blocks for the other womps still come first. The block replaces
`http://*.womp.land { abort }` in today's Caddyfile. The redirect from `womp.land` itself
stays.

We tried this with Caddy 2.11.2 and its own test certificates. A subdomain and a custom
domain both worked, unknown names got no certificate, and the named blocks and the
`womp.land` redirect worked as before. Certificates from Let's Encrypt are not tested yet.

A custom domain points at web01 with a CNAME. A bare domain such as `bonnieshell.com`
usually cannot have one, and uses an A record.

## Git

Each site has a remote repository, usually on GitHub, and a deploy key that SiteWomp makes
for it. The owner adds the public half to the repository with write access.

- **After a build works, SiteWomp commits and pushes.** The commit names who made the
  change: the person, or the access key. A change that fails to build stays in the
  workspace, uncommitted, until it is fixed.
- **Update** in the admin brings in changes that were pushed from elsewhere, such as from
  a laptop. SiteWomp fetches also when a push is refused.
- **SiteWomp never overwrites either side.** It tries the merge apart from the workspace
  first. When both sides changed the same lines, it stops, names the files and leaves the
  workspace as it was. The live site is not affected.
- **SiteWomp never force-pushes.**

**Rollback** points the site at an earlier release at once. It does not change the files, so
the admin says that the next save publishes them again. The five newest releases of each
site are kept.

## The site's config

`wompland.json` in the root of the repository says how to build the site:

```json
{
  "build": "npm run build",
  "output": "_site"
}
```

An unknown field is an error, so that a typing mistake does not pass in silence. The site
also needs a `package-lock.json`, so that each install gets the same packages.

**Domains and secrets are never in this file.** They are set in the admin. Anyone who can
change a repository, also an agent, could otherwise claim the domain of another site.

## The admin

The admin is at https://site.wompland.com, with sign-in through `@wompland/oidc-client`. A
site belongs to an AuthWomp account id, and another person's site answers 404.

- **All sites:** the address, the last build, how long it took, and whether something
  needs attention.
- **One site:** the build log, the releases, and **Build**, **Update** and **Rollback**. It
  also has the domains, the deploy key and the access keys.
- **Add a site:** a repository address and a name.

It has to work well on a phone.

## Agents

`/mcp` lets an agent work on a site without SSH:

| Tool           | Does                                                          |
| -------------- | ------------------------------------------------------------- |
| `list_files`   | Names the files of the site                                   |
| `read_file`    | Gives a file and its version                                  |
| `save_files`   | Writes and deletes files as one save, and waits for the build |
| `build_status` | Gives the last build, with its log when it failed             |
| `update_site`  | Does what **Update** does                                     |

`save_files` names the version of each file that it changes. When someone else changed the
file since, nothing is saved, and the agent has to read it again. The answer says whether the
change is live or why the build failed, so the agent can fix its own mistake.

**An agent signs in with an access key.** The owner makes one in the admin, for one site.
SiteWomp shows it once, stores only its hash, and can end it at any time.

Sign-in through AuthWomp would be better, and does not work yet. MCP clients must name the
server in a `resource` parameter when they ask a person to sign in, and AuthWomp's
`/authorize` refuses that parameter. Its apps are also all approved by an admin first. An
app that can send its own header, such as Claude Code, works with a key. One that only
offers OAuth sign-in does not.

**A key is as strong as a shell in the builder,** since an agent can change the build
command. That is why the builder has no secrets.

## The editor

The editor comes after hosting. A site turns it on by naming its collections in
`wompland.json`:

```json
{
  "build": "npm run build",
  "output": "_site",
  "collections": {
    "stories": {
      "folder": "story",
      "fields": { "title": "text" }
    }
  }
}
```

The admin then lists the Markdown files in `story/` and makes a form from the fields. A site
without collections is only hosted.

- The editor saves through the same function as MCP. There is one way to change a site.
- Content stays plain files in git, so a site can leave SiteWomp at any time.
- Front matter that the config does not name is kept as it was.

## What is left out

| Left out                                    | Why                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| ActivityPub, comments, webmentions received | They need a live server. andrewshell.org stays on Geekity CMS, which has them      |
| Micropub, IndieAuth                         | Geekity CMS has both, and they were not used                                       |
| rssCloud pings, webmentions sent            | The first site has no feed. They would run after step 4, with `@wompland/rsscloud` |
| Feed folders that serve `index.xml`         | The first site has no feed                                                         |
| Netlify's config and plugins                | `wompland.json` says what SiteWomp needs                                           |
| Incremental builds                          | They left pages out of date                                                        |
| Builds started by a push to GitHub          | A save is the normal way to publish. **Update** covers the rest                    |
| Drafts and previews                         | No site needs them yet                                                             |
| Sites of other people                       | Each site would need its own builder                                               |

## Order of work

Each step ends with something to check on web01.

1. **Hosting.** bonnieshell.com as it is today, with a `wompland.json` and a lockfile, at
   `bonnieshell.womp.land`. Netlify still serves the real domain. Check that an edit in the
   workspace followed by **Build** is live in under 3 seconds.
2. **Agents.** Access keys and MCP. The redesign of bonnieshell.com and its move to the
   current Eleventy are done through them. Then the domain moves from Netlify.
3. **The editor,** with stories as the first collection.

## Open questions

- **Should agents sign in through AuthWomp?** It needs work there, and the access keys may be
  enough. Decide after step 2.
- **Can a build reach DigitalOcean's metadata address?** The builder needs the internet for
  `npm ci`, but should not reach `169.254.169.254`. Settle it in step 1.
- **What happens to the site when web01 restarts?** Sites are down until `sitewomp` is up.
  A static site on Netlify does not have that problem.
