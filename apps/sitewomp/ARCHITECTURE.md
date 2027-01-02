# SiteWomp architecture

**Status: hosting, [agents](#agents) and [the editor](#the-editor) are built.**

SiteWomp hosts static websites and edits them. Each site is a folder of files with
a build command, such as an Eleventy site. When someone saves a change, SiteWomp
builds the site and puts it live. After that, it records the change in git.

The first site is bonnieshell.com.

## What it is for

A save should be live in a few seconds. On Netlify, the same change means a commit,
a push and a wait of more than a minute.

These rules keep SiteWomp fast:

1. **Nothing between a save and the live site waits for another service.** GitHub
   can be down and a save still goes live. The one exception is a save that changes
   `package.json` or `package-lock.json`, because its packages come from npm.
2. **The files on the server are the live source.** Git is their history and
   backup.
3. **The builder keeps running.** A build starts no container, clones nothing and
   installs packages only when `package.json` or `package-lock.json` changed.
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

Each site has a queue, in which git, saves and copies of its files take turns with its builds. So no
code of a site runs while SiteWomp works in its workspace, and writing a save never waits for the
build of another site. Fetches and pushes have a queue of their own, because going live never waits for a
repository.

```ts
/** One row per site. The build loop takes sites whose `savedAt` is newer than `builtAt`. */
interface SiteState {
  /** When the workspace last changed. Set before the files are written, and again after. */
  savedAt: number;
  /** The `savedAt` that the last finished build started from, whether it failed or not. */
  builtAt: number;
  /** What visitors see. Undefined until the first build works. */
  liveRelease?: ReleaseId;
  /** Undefined when the last build worked. */
  failure?: { log: string; at: number };
  /** Who made the changes that no commit has yet. Empty when everything is committed. */
  uncommittedBy: Author[];
}
```

`savedAt` is set twice for two reasons. The first time means that a crash during the write
still leads to a build. The second time means that a build which started during the write,
and so may have read half of it, is followed by another.

A restart needs no special recovery. The build loop finds every site whose last save
has no finished build. A site whose last build worked and that still has names in
`uncommittedBy` gets its commit, and each push sends whatever is not on the remote yet.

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

|              | `sitewomp`                                | `builder`               |
| ------------ | ----------------------------------------- | ----------------------- |
| Does         | Admin, MCP, git, serves every site        | Installs and builds     |
| Has          | Database, sign-in key, deploy keys        | No secrets              |
| Mounts       | `/data` and `/workspace`                  | `/workspace`            |
| Networks     | Its own with the builder, and `telemetry` | Its own with `sitewomp` |
| Memory limit | 512 MB                                    | 550 MB                  |

The builder has one job behind a small HTTP API: build this site, and send back the log
and the result. It stops a build after two minutes, and the installing of packages after five. SiteWomp waits for
eight, so it never touches the workspace of a site while code of that site runs. After a restart it first waits until
the builder is idle. Before the builder answers, it
ends every other process in its container, also those that a build moved out of its process group.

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
- **SiteWomp refuses a site with a git repository inside it.** Moving the site's own git
  folder is not enough. We tried a build that makes a repository in a subfolder and names a
  script as its `core.fsmonitor`. SiteWomp's next `git add` or `git status` ran that script.
  So SiteWomp looks for a nested `.git` before it runs git. It looks in every folder, also in the output
  and `node_modules`: a site can show those to git with its own `.gitignore`, and a filter in such a
  repository ran a program too. It also runs every git command
  with `-c core.fsmonitor=false`, which stopped the script, in case a build adds one after
  the check.
- **Releases are outside the workspace,** so a build cannot change what is live.
- **A build can read DigitalOcean's metadata address,** `169.254.169.254`. We looked at what web01
  gives there. It has the host name, public SSH keys and DigitalOcean's own setup scripts, and no
  secret, so nothing blocks it. The droplet's user data has to stay empty.
- **SiteWomp does not follow symbolic links out of a site's workspace** when it reads,
  writes or copies files. Otherwise a build could publish a file from `/data`. A check
  before the write is not enough, because a running build could put a link there in
  between. The code has to open each file in a way that cannot follow a link.
- **Caches survive between builds,** because only the output folder is emptied. A site
  that resizes images writes them to an ignored folder such as `.cache` and copies them
  to the output. The home folder of a build is new each time, so npm's own cache does not survive. Only a
  change of the packages needs it.

### One build cannot reach another site

The sites share one builder container, but the build of one site cannot read or change the files of
another:

1. Before each build, every site belongs to the user that SiteWomp runs as, and is closed to all others.
2. The builder hands one site to the build user, uid 1001. That user installs the packages and
   runs the build command. It has no other rights.
3. When the build is over, the builder ends every process that is left. Then it takes the site back and
   empties the temporary folders.

This needs root, so the builder is root inside its container. It has only the rights to open and
change the files there, to switch users and to end processes, and root runs no code of a site. If it
cannot tidy up, it stops, and Docker starts it again. A start tidies up first, and takes back whatever a crash left
with the build user.

A build can still reach the builder's own address, and could order a build in the folder of
another site there. So the builder refuses requests from its own container.

For the 19,000 files of bonnieshell.com, handing over takes 0.15 s on web01, and so does taking back.

We looked at three other ways:

- **A container for each build** needs access to Docker, which is the same as root on web01.
- **A sandbox inside the container,** such as bubblewrap, needs rights that Docker takes away by default.
- **A user for each site** needs a list of users to keep, and gains nothing while builds run one at a
  time.

**What this does not do:**

- **A build can use the network freely.** A site may read its content from another service while it is
  built, such as from a headless CMS. The risk is that a bad package uses web01's address to do harm. A
  build can also reach private addresses, such as those of DigitalOcean's private network. No site needs
  those. Nothing blocks them yet, but a firewall on the server could.
- **Nothing limits how many sites one person adds, how often they build, or how much they store.** One
  person can keep the others waiting, or fill the disk that all womps share.
- **Nobody has to prove that a domain is theirs.** It matters only when someone adds a domain before its
  owner does. The owner then cannot add it, until someone with access to web01 corrects SiteWomp's
  database.

So SiteWomp is for people that the admins of WompLand trust, and not for everyone.

## Serving sites

One port serves everything. The host name says what to answer:

- The host of `APP_URL` gets the admin and MCP.
- The address of a site gets that site's live release.
- Any other host gets 404. The exception is `/domain-check`, which Caddy asks at
  `127.0.0.1:8794`.

Every site has an address on `womp.land`, such as `bonnieshell.womp.land`. It can also have
domains of its own. One of a site's addresses is the main one, and the others redirect
to it. The person chooses which one that is. SiteWomp does not check who owns a domain, because it is
only for [people that the admins trust](#one-build-cannot-reach-another-site). The redirect is a
temporary one (302). Browsers remember a permanent one, which would send visitors in circles after the
main address changed. Sites are on `womp.land` and not on `wompland.com`, so that the scripts of a site
never run on the domain where people sign in.

`/about/` answers with `about/index.html`, and `/about` redirects to `/about/`. A folder
without an `index.html` answers with its feed: `index.xml` as RSS, `index.atom` as Atom or `index.json` as JSON
Feed. The starter, 11ty-mdweb, puts its feeds at such addresses, like `/feed/`. A path
with no file gets the site's `404.html` with status 404. The live release of each site is
kept in memory, so a switch is one assignment and no request sees half of a release.

Browsers ask for each file again and get a 304 when it did not change, so a visitor never sees an old
page. SiteWomp does not answer requests for a part of a file yet, which Safari needs to play a video.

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

Each site has a repository on GitHub, and a deploy key that SiteWomp makes for it. No key opens a
second repository. The owner adds the public half to the repository with write access.

- **After a build works, SiteWomp commits and pushes.** The commit names who made the
  change: the person, and the agent if one did it, such as `Ada Lovelace with claude.ai`. An agent's token
  has no name in it, so SiteWomp remembers what the owner was called at their last visit. Its email address is SiteWomp's own, because the
  repository can be public. A change that fails to build stays in the
  workspace, uncommitted, until it is fixed. A save that arrives during a build waits for its own build
  before it is committed.
- **Update** in the admin brings in changes that were pushed from elsewhere, such as from
  a laptop. SiteWomp fetches also when a push is refused.
- **SiteWomp never overwrites either side.** It tries the merge apart from the workspace
  first. When both sides changed the same lines, it stops, names the files and leaves the
  workspace as it was. The live site is not affected. Changes that are not committed yet,
  because their build failed, count as SiteWomp's side. It also stops when the repository adds a file
  where the site has one that it ignores.
- **SiteWomp never force-pushes.**

### Updates by GitHub

A site can have a webhook, by which GitHub says that someone pushed. The push then goes live without
**Update**. The owner makes it on the Hosting page, which shows what to copy to GitHub.

- **The address is `/webhooks/github/<site>` on the host of `APP_URL`.** Nobody is signed in there, so the
  signature is all that counts. SiteWomp checks the `X-Hub-Signature-256` of the body as it came, before it
  reads anything in it. A wrong signature, a site without a webhook and a name without a site get the same
  answer.
- **A push to the main branch does what Update does,** in the background, because GitHub waits only ten
  seconds. Other branches and events change nothing. A conflict and a failed build show where they do after
  **Update**. The warning stays through later saves and builds, until SiteWomp could make the site and its
  repository equal.
- **A push of SiteWomp itself changes nothing.** GitHub tells about those too. The site has their newest
  commit already, so SiteWomp does not even look at the repository. A delivery that comes twice ends in the
  same way.
- **Many pushes make few builds.** A push during an update leads to one more update after it, however many
  there are. So none is lost.
- **After a restart, every site with a webhook looks at its repository once.** GitHub does not call again
  about a push that nobody heard of, such as one during a deploy.
- **A delivery can have 5 MB,** and ten can arrive at a time. Anyone can send something to the address, and
  the memory of the container has to hold it. GitHub's own limit is 25 MB. A push that is too long for
  SiteWomp needs **Update**.

**The secret is in the database as it is.** A signature cannot be checked with a hash of the secret. A key to
encrypt it would be in the same folder, which has the deploy keys too, and no build can read that folder.
Each site has a secret of its own, of 32 random bytes. Whoever has it can only make SiteWomp get what is in
the repository. It is in a table of its own and not in `Site`, so it cannot get into a log or an answer to
an agent by mistake. Only the Hosting page shows it.

**Rollback** points the site at an earlier release at once. It does not change the files, so
the admin says that the next save publishes them again. A build that runs at that moment changes
nothing that visitors see. The five newest releases of each
site are kept.

## The site's config

`wompland.json` in the root of the repository says how to build the site:

```json
{
  "build": "npm run build",
  "output": "_site"
}
```

`output` has to be a folder inside the site, and not the site itself. The builder empties
it, so `.` or `../other-site` would delete files that are the live source. SiteWomp copies
from it, so `../../data/keys` would publish the deploy keys. Both containers check it.

The other names are for [the editor](#the-editor), and each is optional:

| Name          | Says                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| `collections` | Which folders of Markdown files people edit, and what is in them                      |
| `media`       | The folder of the pictures, and their address on the site                             |
| `settings`    | The JSON file with the settings of the site, for 11ty-mdweb `content/_data/site.json` |
| `editor`      | `visual` or `markdown`, which is what the editor opens with                           |

An unknown field is an error, so that a typing mistake does not pass in silence.

`package-lock.json` makes each install get the same packages. When it is missing or does not fit
`package.json`, the builder runs `npm install`, which brings it up to date, and the next commit has it.
An agent can so change the version of a package without running npm itself.

**Domains and secrets are never in this file.** They belong in the admin. Anyone who can
change a repository, also an agent, could otherwise claim the domain of another site.

## The admin

The admin is at https://site.wompland.com, with sign-in through `@wompland/oidc-client`. A
site belongs to an AuthWomp account id, and another person's site answers 404. Someone already signed
in to AuthWomp is signed in when they open SiteWomp: a page load without a session asks AuthWomp each
time, and anyone it does not know sees the homepage.

- **All sites:** the address, the last build, how long it took, and whether something
  needs attention.
- **One site:** its desk, where a person writes. A site without collections shows its hosting instead.
- **Hosting:** the log of a failed build, the releases, and **Build** and **Update**. **Go back** next
  to a release is the rollback. The domains of the site and [its webhook](#updates-by-github) are here too.
- **Webmentions:** [what others wrote](#webmentions) about the pages, for the person to approve.
- **Add a site:** a repository address and a name. The page then shows the deploy key and where on
  GitHub to add it. A site that was never live can be removed.
- **An empty repository:** SiteWomp offers to start with
  [11ty-mdweb](https://github.com/geekitycom/11ty-mdweb), at the newest release of the major version in
  `src/starter.ts`. A release that breaks what SiteWomp knows about it has to be a new major version. SiteWomp
  leaves out `.github` and `CHANGELOG.md`, which are only for releases of the starter. It adds `wompland.json`,
  writes the `womp.land` address of the site into `content/_data/site.json`, and pushes that as the first
  commit. Then it gets the files as it does for any other site. So nothing is live before the repository
  has it, and a deploy key without write access shows at once.

It has to work well on a phone.

## Agents

`/mcp` lets an agent work on a site without SSH:

| Tool            | Does                                                               |
| --------------- | ------------------------------------------------------------------ |
| `list_sites`    | Names the person's sites                                           |
| `list_files`    | Names the files of the site, without those that git ignores        |
| `read_file`     | Gives a text file and its version                                  |
| `save_files`    | Writes and deletes files as one save, and waits for the build      |
| `build_status`  | Gives the last build, and says whether the site has a given commit |
| `list_releases` | Names the releases, with their times and the one that is live      |
| `update_site`   | Does what **Update** does                                          |
| `build_site`    | Does what **Build** does                                           |
| `go_back`       | Does what **Go back** does                                         |

`save_files` names the version of each file that it changes. When someone else changed the
file since, nothing is saved, and the agent has to read it again. The answer says whether the
change is live or why the build failed, so the agent can fix its own mistake. After 45 seconds it
says that the build is not done yet, because agents give up on slow answers. A request can have 1 MB.

An agent that pushes to the repository itself names its commit in `build_status`. The answer says whether
the site has the commit, and whether that is live. After a conflict, it says that visitors do not see what
was pushed, and names the files.

**Domains, webhooks, and adding and removing sites stay in the admin.** An agent has no tools for them.

Reads and saves take turns with the builds, as git does. So they can look for symbolic links first and
trust what they find. The cost is that a read waits while packages of the same site are installed.

Agents write text only. Pictures come in through [the editor](#pictures), or the repository and **Update**.

Every tool but `list_sites` names the site that it works on.

**An agent signs in through AuthWomp.** `docs/agents.md` in the repository root has the design. A person connects Claude once, and it can then work on all
of their sites. There are two scopes, `sitewomp.sites.read` and `sitewomp.sites.write`. The
person ends it on their AuthWomp account page.

**Write access is as strong as a shell in the builder,** since an agent can change the build
command. That is why the builder has no secrets.

## The editor

A person edits the content of a site in the admin, also on a phone. A site turns this on by
naming its collections in `wompland.json`:

```json
{
  "build": "npm run build",
  "output": "_site",
  "settings": "content/_data/site.json",
  "media": { "folder": "content/uploads", "address": "/uploads/" },
  "collections": {
    "posts": { "type": "posts", "folder": "content/posts" },
    "stories": { "folder": "story", "fields": { "title": "text" } }
  }
}
```

An empty repository that starts with 11ty-mdweb gets all of this. For any other site, a person fills it in
under **Settings**, which writes the file. So nobody has to edit JSON, and everybody can.

**A collection has a type.** `posts`, `pages` and `wiki` are the content of 11ty-mdweb, and SiteWomp knows
their front matter. Any other folder has the fields that the config names. A field is a type, such as
`"title": "text"`, or a map with `type`, `label`, `hint` and `options`. The types are in
`src/content/fields.ts`.

**A post has a kind:** note, article, photo, link, reply, repost, like or RSVP. The front matter decides
which, by the rules of 11ty-mdweb, so there is no field for it. When a person pastes the address of a page,
SiteWomp reads the page and fills in its title and its author. It does that through `@wompland/outbound`,
which refuses private networks.

### What a save does

- **The editor saves through the same function as MCP.** There is one way to change a site.
- **Content stays plain files in git,** so a site can leave SiteWomp at any time.
- **A save changes only what the person changed.** SiteWomp replaces the value of a field inside the
  front matter and leaves every other byte, such as comments and fields that it does not know. A value that
  the form cannot show stays as it is, and the page says so.
- **Nobody loses what they wrote.** When the file changed after the person opened it, they get their text
  back with the other version above it, and decide. Fields that they did not change keep the other version.
- **Text and lists never wait for a build.** During a build, the pages show them as SiteWomp last read or
  wrote them. It remembers the eight sites that were used last, with up to
  32 MB of text together. For another one, the person waits. A save waits, because the build has the files. So does the preview of a picture.
- **A site has limits, so that it does not use up the memory of the server.** A list keeps only what it shows of each entry. A site can
  have 16 MB of text and 10,000 files in the folders that SiteWomp lists, and each collection has a folder of its own.
- **The admin saves the changes to the entries of a site one after the other,** so two posts that are saved
  at once get an address each. An agent chooses its addresses itself.
- **The title names a new file.** A later change of the title keeps the file name.
- **A published page keeps its address.** 11ty-mdweb makes the address from the title when the file does not
  name one. So SiteWomp writes `permalink` into a post or a page when it is published, or before a new title
  would move it. Two pages never get the same address, because that stops the build.
- **The trash is a folder.** For the types of 11ty-mdweb it is `_trash` next to the folder, which 11ty-mdweb
  does not build. Any other collection deletes the file, and git still has it.

### Two editors, one format

The visual editor is ProseMirror, and the other one is CodeMirror. Both save Markdown, and a person can
switch while they write.

A visual editor usually writes all of the Markdown again in its own style. This one keeps the text of each
block that nobody changed. A block with something that it cannot show, such as HTML, is there as source.

These two are the only large scripts in the admin. Only a page with an editor loads ProseMirror, and it
loads CodeMirror when the person wants Markdown.

### Pictures

A picture in a text can have a width, and the visual editor writes it as Obsidian does: `![A kite|300](…)`.
A person drags a corner of the picture or types the width.
Markdown has no sizes of its own, and this is still Markdown that every reader knows. 11ty-mdweb shows the
picture in that width. A template that does not know sizes shows the picture as it is, with the number in its
description.

A person adds pictures on the page **Media**, or right in a text by dropping or pasting them. The browser
makes photos smaller first, which also removes the place where they were taken. It makes a JPEG from the
format of an iPhone, or says that it cannot. They go into a folder
of the month, such as `content/uploads/2026/12/`. Pictures that are added together lead to one build.

Each file has a page of its own, with its address to copy and the entries that name it. SiteWomp looks through
the text of every entry for that, and says so when it cannot read some. It does not look at the settings or the
layouts of the site.

A person can rename a file there. Its name is a part of its address, so SiteWomp puts the new one into the
text of every entry, also of those in the trash, and into the settings. Everything is in one save. It changes only the name in an address,
and leaves the same path at another host alone. Without the text of every entry it renames nothing. Layouts and
data files keep the old address.

Pictures are in git like everything else. That keeps a site in one place, and makes its repository
grow. A file can have 20 MB, and one request can have 25 MB. SiteWomp takes one request of a
person at a time, because reading it needs several times its size in memory. The browser sends more files in several requests.

### Posts with a date

A build leaves out posts with a later date. SiteWomp looks once a minute for posts whose date has come, and
builds their site again. A site that it cannot read does not stop the others. It does not build when a person went back to an earlier release, because that has to stay.

## Webmentions

A site of 11ty-mdweb can take [webmentions](https://www.w3.org/TR/webmention/). Another site then says
that it links to a page, and the page shows that once the person approves it. **Take webmentions** on the page
**Webmentions** starts it. It writes the address, `/webmention` on the site, into the settings of the site,
because the pages name it from there.

1. **Someone sends one.** SiteWomp checks that the live site has the page, puts the webmention in line and
   answers 202. It asks no other server while the sender waits.
2. **SiteWomp reads the source** through `@wompland/outbound`. The source has to link to the page. The
   microformats on it say whether it is a reply, a like, a repost or a mention, and who wrote it.
3. **It waits for the person,** who approves it, rejects it, or blocks the site that it came from.
4. **An approval is a save** like any other. It writes the webmention into a file in
   `content/_data/comments`, so the next build has it in the HTML and in the Markdown of the page.

- **Only approved ones are in the files.** The repository can be public, so what waits and what was rejected
  is in the database.
- **The person approves what they read.** When the source changed since, SiteWomp asks again. When an approved
  one is sent again with other words, the page keeps the old ones until then.
- **Its author can take it back.** When the source is gone or has no link any more, and it is sent again,
  SiteWomp takes it off the site without asking. It waits with that while a person went back to an earlier release.
- **A no stays.** One that was rejected or taken off the site does not come back when it is sent again.
- **SiteWomp keeps plain text,** because 11ty-mdweb puts the HTML of a comment on the page as it is. Links and
  pictures in a reply are lost.
- **Anyone can send them, so there are limits.** A site has up to 100 new ones in line, 10 of them from one host,
  and 500 that wait for the person. SiteWomp looks at those of a site one after the other. It tries a source that it
  cannot read three more times, over about seven hours.
- **The owner can get an email** when one waits for them. They turn it on for each site, and what waits then is not in
  an email. AuthWomp sends it from a template that an admin wrote, so SiteWomp has no key for mail and never sees an
  address. It comes within about a minute, and then at most once an hour with everything since. It is about what SiteWomp
  has checked, never about what was only sent. The link in it leads to the page, because a link that approves by itself
  would also do that for a mail scanner. When AuthWomp does not send it, the page says so, and SiteWomp tries again an
  hour later.
- **The file format is that of Geekity CMS,** with the same names and ids, so a site can move between the two.

Someone who sends one for a page without comments, such as a list of posts, also hears 202. SiteWomp finds that out later and forgets it.

## What is left out

| Left out                                   | Why                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------- |
| ActivityPub, comments without a webmention | They need more of a live server. andrewshell.org stays on Geekity CMS, which has them |
| Micropub, IndieAuth                        | Geekity CMS has both, and they were not used                                          |
| rssCloud pings, webmentions sent           | The first site has no feed. They would run after step 4, with `@wompland/rsscloud`    |
| Netlify's config and plugins               | `wompland.json` says what SiteWomp needs                                              |
| Incremental builds                         | They left pages out of date                                                           |
| A preview of a draft                       | The visual editor shows the text. The page around it needs a build                    |
| Limits per person, proof of a domain       | Only [people that the admins trust](#one-build-cannot-reach-another-site) have sites  |

## Order of work

Each step ends with something to check on web01.

1. **Hosting.** bonnieshell.com as it is today, with a `wompland.json` and a lockfile, at
   `bonnieshell.womp.land`. Netlify still serves the real domain. Check that an edit in the
   workspace followed by **Build** is live in under 3 seconds.
2. **Agents.** The scopes and MCP. The redesign of bonnieshell.com and its move to the
   current Eleventy are done through them. Then the domain moves from Netlify.
3. **The editor,** with stories as the first collection.

## Open questions

- **What happens to the site when web01 restarts?** Sites are down until `sitewomp` is up.
  A static site on Netlify does not have that problem.
