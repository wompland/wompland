# Deploying SiteWomp

SiteWomp runs on web01 as a Dockge stack in `/opt/stacks/sitewomp`, behind Caddy. Its admin is at
https://site.wompland.com, and each site is at `https://<name>.womp.land`. Each release has its own
image, built by GitHub Actions and pushed to `ghcr.io/wompland/sitewomp:<version>`. Releases reach
the server the same way as AuthWomp's; see `apps/authwomp/deploy/README.md`.

```sh
scripts/deploy-app sitewomp sitewomp-v1.0.0
```

Sites are offline for a few seconds during a deploy, because SiteWomp itself serves them. A build that
the deploy stops starts again by itself.

The stack has two containers from one image. `sitewomp` serves the admin and the sites. `builder`
runs the code of the sites, so it gets no `.env` and no `/data`. It starts as root, with only the rights
that `compose.yaml` names, and runs each build as uid 1001. While a site is built, its files belong to that
user. Afterwards they belong to `shellab` again.

`scripts/deploy-app` changes only the image lines of `compose.yaml` on the server. When a release
changes anything else in this folder's `compose.yaml`:

1. Keep a copy of the file on the server.
2. Make the same changes to the file on the server, and leave its image lines as they are.
3. Deploy, and check with `docker compose ps` that the builder is up and not restarting. `deploy-app`
   looks only at SiteWomp.

If `deploy-app` goes back to the release before, or you do, put the old file back at once and run
`docker compose up -d`. The old builder does not know the new settings.

## Setting up the server

Do this once, before the first deploy.

1. **Point the domains at web01.** Add DNS records for `site.wompland.com` and `*.womp.land`.

2. **Make the image public.** After the first image is pushed, open the `sitewomp` package under the
   wompland organization's packages, choose **Package settings**, and change its visibility to public.

3. **Create the stack.**

   ```sh
   ssh wompland01web
   mkdir -p /opt/stacks/sitewomp/data /opt/stacks/sitewomp/workspace
   cd /opt/stacks/sitewomp
   ```

   Copy `compose.yaml` and `env.example` from this folder into it, rename `env.example` to `.env`,
   fill it in and run `chmod 600 .env`. The image runs as uid 1000, which is `shellab`, so the two
   folders need no other owner. The `telemetry` network must exist already. AuthWomp's setup
   creates it.

4. **Deploy.** Run `scripts/deploy-app` with the release tag.

5. **Add the Caddy blocks.** Copy `/etc/caddy/Caddyfile` to a backup. Put the `on_demand_tls` option
   from `Caddyfile` in this folder into the global options, and add the other two blocks. Take out
   any other block for `*.womp.land`. Then validate and reload as AuthWomp's README shows.

6. **Add SiteWomp to AuthWomp.** At https://auth.wompland.com/admin, choose **Add an app**. Type the
   name SiteWomp and the address `https://site.wompland.com`. A new app is open
   only to admins. Open it only to groups of people that you trust, because
   [their builds run on your server](../ARCHITECTURE.md#one-build-cannot-reach-another-site). Then choose **Approve**.

## Adding a site

The repository can be empty. Otherwise it needs a `package.json`, and a `wompland.json` that names the
build command and the output folder. See [the site's config](../ARCHITECTURE.md#the-sites-config).

Then add the site:

1. Open https://site.wompland.com and choose **Add a site**.
2. Add the key that SiteWomp shows to the repository on GitHub, with **Allow write access** ticked.
3. Choose **Get the files**. SiteWomp installs the packages, builds the site and puts it live. For an
   empty repository, SiteWomp then offers **Start with 11ty-mdweb**.

## Putting each push live

With a webhook, a push to the main branch on GitHub goes live by itself. Otherwise, choose **Update**
after each push. You need admin access to the repository.

1. Open the site in the admin, go to **Hosting**, and choose **Make a webhook** under **Updates by GitHub**.
2. Follow the link there to GitHub, and copy the address and the secret from the page to GitHub's form.
3. Set **Content type** to **application/json**, leave **Just the push event**, and choose **Add webhook**.
4. Load the Hosting page again. It says when GitHub last called.

If it says that GitHub has not called yet, open the webhook on GitHub and look at **Recent Deliveries**. The
answer of SiteWomp there says what is wrong. A 401 means that the two secrets differ.

## Giving a site its own domain

1. On the page of the site, under **Addresses**, add the domain, and also its `www` subdomain if it has
   one.
2. Choose **Make main** next to the domain. `<name>.womp.land` now leads there, so nobody sees another
   address during the move.
3. At the DNS provider, note the old records. Then point the bare domain at web01's IP address with an
   A record, and `www` at `<name>.womp.land` with a CNAME record. Delete any other A, AAAA and CNAME
   records of those two names, and leave records such as MX and TXT.
4. Open the domain. The first visit takes a few seconds, because Caddy gets the certificate then.

To go back, restore the old records.

## Emails about webmentions

SiteWomp can email the owner of a site when a webmention waits for them. AuthWomp sends the email, so it needs a mailer.
Do this once, as an admin at https://auth.wompland.com/admin:

1. Open SiteWomp and approve that it may email people.
2. Under **Email templates**, choose **Add a template**, and fill it in as below. SiteWomp sends exactly the fields
   `site`, `summary`, `webmentions` and `page`, and the template has to use all four.
   - **Key:** `sitewomp-webmentions`
   - **Subject:** `{{site}}: {{summary}}`
   - **Body:**

     ```text
     Hi {{user.name}},

     This waits for you on {{site}}:

     {{webmentions}}

     Approve or reject it: {{page}}

     To stop these emails, choose "Stop the emails" on that page.
     ```

   - **Send to:** leave it empty, and tick **Also send to the signed-in person**. AuthWomp refuses the template with any
     other address.
   - **Apps that may send it:** SiteWomp

Then each owner chooses **Email me** on the **Webmentions** page of their site. If no email comes, that page says so, and
the log of SiteWomp has AuthWomp's answer.

## Connecting an agent

Claude and other agents can read and change sites at `https://site.wompland.com/mcp`. They can also update
and build a site, and go back to an earlier release.

1. At https://auth.wompland.com/admin, open SiteWomp and approve that it is an API.
   This is needed once.
2. In Claude, add a connector with the address above, and agree to what AuthWomp shows. For Claude
   Code, run `claude mcp add --transport http sitewomp https://site.wompland.com/mcp`.

An agent that may change files can also change the build command, so it can run any program in the
builder.

## Editing content in the admin

A site that started with 11ty-mdweb is ready. For any other site, open the site in the admin, go to
**Settings** and then **Content and build**:

1. Choose **Add a collection**, and name the folder with its Markdown files.
2. For pictures, fill in the folder, such as `assets/img`, and the address where the site publishes it,
   such as `/assets/img/`. **Media** is then in the menu.

These settings are in the `wompland.json` of the site. See [the editor](../ARCHITECTURE.md#the-editor).

## Changing a site over SSH

The files of a site are in `/opt/stacks/sitewomp/workspace/<name>`. Change them there, and then choose
**Build** in the admin. When the build works, SiteWomp commits the change and pushes it. During a build
the folder is closed to you.

## When a site differs from its repository

The page of the site shows what git said. Nothing is lost, and visitors see the last build.

- **Permission denied, or the key is read-only:** add the key again with write access, and choose
  **Update**. The key is in `/opt/stacks/sitewomp/data/keys/<name>.pub`.
- **Both changed the same lines:** make the named files equal in both places, then choose **Build**.
- **A git repository inside the site:** delete the `.git` folder that the page names, then choose
  **Build**.

## Backups

web01's daily DigitalOcean backups include `data/` and `workspace/`. The files of each site are also in
its repository, except changes whose build failed.

`data/sitewomp.db.sign-in.json` holds SiteWomp's key and session secret, and `data/keys/` holds the
keys that can write to the repositories. Treat a copy of either like a password. If someone else may
have the keys, delete them on GitHub, under **Settings** and then **Deploy keys** of each repository.
`data/sitewomp.db` holds the secrets of the webhooks. With one, someone can only make SiteWomp update the
site. **Make a new secret** on the Hosting page ends that.

Keep the droplet's user data empty. A build can read it at `169.254.169.254`.
