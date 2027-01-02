# @wompland/pages

The parts that are the same on every page of every womp that renders HTML on its server.

```ts
import { appMenu, column, pageShell, type Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({
  name: 'OpmlWomp',
  version: manifest.version,
});

export function pageLayout(title: string, body: Html): Html {
  return page(
    { title, head: script('app-menu.js'), header: appMenu() },
    column(body),
  );
}
```

`page` writes the document, its icons and style sheet, and the header with the logo. A womp keeps a
`layout.ts` of its own, which says what its header and pages hold besides that. `pageHeading`,
`notice` and `formField` are for the body.

## Headers

A policy is an object with the sources of each directive, so a page that needs more replaces one:

```ts
import { pageCsp, setPageHeaders } from '@wompland/pages';

setPageHeaders(c, { ...pageCsp(issuer), 'media-src': 'https:' });
```

## Assets

The womp's style sheet imports the classes that this package uses:

```css
@import '@wompland/styles/womp.css';
@import '@wompland/pages/pages.css';
```

Its `vite.config.ts` builds the script that fills in the app menu. The script asks the routes of
`@wompland/oidc-client` who is signed in and which womps they may use.

```ts
input: { 'app-menu': '@wompland/pages/app-menu' }
```
