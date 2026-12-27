# Embed a blogroll or a river on your site

RiverWomp serves two custom elements that any page can load: `<river-blogroll>` and `<river-river>`. They replace Dave Winer's `blogroll.js` and `riverviewer.js` and the scripts those load from S3. They use no framework. They render into the page's own DOM with FeedLand's class names, so CSS written for FeedLand's clients still applies.

The examples use `https://river.wompland.com`. If you run your own RiverWomp, use its origin.

## Before you start

RiverWomp serves a list to these elements once someone follows it. Sign in at https://river.wompland.com, choose **Add river**, and give the list's URL exactly as you will write it in the `opml` attribute. The list works for as long as at least one person has a public river for it. A private river cannot be embedded. For any other list, the server answers 403, and the element shows the message "This server does not serve that OPML list." or its [fallback content](#show-fallback-content).

## Add the elements

1. Load RiverWomp's stylesheet and the module for each element that you use:

   ```html
   <link
     rel="stylesheet"
     href="https://river.wompland.com/static/client/river.css"
   />
   <script
     type="module"
     src="https://river.wompland.com/static/client/river-blogroll.js"
   ></script>
   <script
     type="module"
     src="https://river.wompland.com/static/client/river-river.js"
   ></script>
   ```

2. Put each element where it goes on the page:

   ```html
   <river-blogroll
     id="idBlogrollContainer"
     opml="https://iheartrss.com/subscriptions.opml"
   ></river-blogroll>

   <river-river
     id="idRiverContainer"
     opml="https://iheartrss.com/subscriptions.opml"
   ></river-river>
   ```

3. Remove the old FeedLand includes: the `blogroll.js`, `riverviewer.js` and jQuery script tags, and the S3 stylesheets that came with them.

The elements take these attributes:

| Attribute          | Element            | Value                                                                                           |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------------------- |
| `opml`             | both               | The OPML list's URL. Required.                                                                  |
| `server`           | both               | The RiverWomp server. Defaults to the server that the module came from.                         |
| `socket`           | `<river-blogroll>` | The server's websocket. Defaults to `wss://<server host>/_ws/`, or `ws:` for an `http:` server. |
| `max-title-length` | `<river-blogroll>` | Feed titles longer than this are cut. Defaults to 60.                                           |

If you change an attribute while the element is on the page, the element starts over.

## Show fallback content

Put content inside either element to show it when the live version is not available, for example a plain list of links:

```html
<river-blogroll opml="https://example.com/blogroll.opml">
  <ul>
    <li><a href="https://example.org/">Example blog</a></li>
  </ul>
</river-blogroll>
```

Visitors without JavaScript see the list at once. With JavaScript, `river.css` keeps the list hidden, with its space reserved, for up to two seconds while the feeds load. Most visitors then see only the live blogroll. If loading takes longer, the list shows until the live blogroll replaces it. If the feeds cannot load, or an attribute is missing or not valid, the list shows at once and stays, and the browser's console says why. An empty element shows a loading message or an error message instead.

Put text inside an element such as `<p>`. The stylesheet cannot hide loose text, so loose text shows while the feeds load.

To show the list from the start, add this rule to your own CSS, outside any layer:

```css
river-blogroll > * {
  animation: none;
}
```

Load the modules with `type="module"` and without `async`, as in step 1. An `async` module can start before the browser has read the content inside the element.

## What updates by itself

The blogroll updates live. It listens on the server's websocket, and when a feed gets new posts, the blogroll shows the feed's new time. When the blogroll is sorted by **When**, newest first, it moves that feed to the top. If the connection drops, the blogroll reconnects, and waits longer after each failure, up to a minute. After each reconnect it reads the feed list again, so a page that was asleep, or that lost its connection while the server restarted, shows the updates it missed. It also reads the list again when its first connection succeeds only after retrying. Catching up updates the feeds already shown; a feed added to or removed from the list appears or goes on the next page load. When you remove the element from the page, it closes the connection.

The river does not update live. It loads its posts once. To see new posts, reload the page. Only the relative times ("5 min") advance, once a minute.

## Keep FeedLand's ids if your CSS uses them

The elements style themselves through classes, not ids. If your CSS selects FeedLand's `#idBlogrollContainer` or `#idRiverContainer`, give the elements those ids, as in step 2. The blogroll element is the focusable `.divBlogrollContainer` itself, and the river element is the `.divRiverContainer` itself, so rules that start from those ids still match.

## Style the elements with your own CSS

RiverWomp's defaults are all in the `river` cascade layer, `@layer river`. A rule that you write outside any layer wins over every rule in that layer, whatever the specificity of either rule. You do not need `!important` or long selectors. If your own CSS uses layers, declare `river` first, so that your layers come after it:

```css
@layer river, site;
```

To change the default colours without writing rules, set these custom properties on the element or on one of its ancestors:

| Property          | Used for                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `--river-muted`   | Times, sort controls, feed dates, and never-read feeds.                                                                      |
| `--river-rule`    | Lines between rows and between river sections.                                                                               |
| `--river-cursor`  | The blogroll's keyboard cursor row, while the blogroll has focus.                                                            |
| `--river-error`   | Error messages.                                                                                                              |
| `--river-focus`   | The bar on the blogroll's cursor row while the blogroll has keyboard focus, and the blogroll's outline while it has no rows. |
| `--river-link`    | A river item's headline when the pointer or focus is on it.                                                                  |
| `--river-bg`      | The page background, behind river section labels.                                                                            |
| `--river-code-bg` | Code and preformatted text in river items.                                                                                   |

The elements use FeedLand's class names, such as `.trBlogrollFeed`, `.divRiverSection` and `.divRiverItem`. They also use these classes of their own:

| Class                        | Marks                                                                                                                                                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.river-status`              | A loading message or an empty-list message.                                                                                                                                                                                                                             |
| `.river-status--error`       | A status message that reports an error.                                                                                                                                                                                                                                 |
| `.river-failed`              | The `<river-blogroll>` or `<river-river>` element itself, when it could not load.                                                                                                                                                                                       |
| `.river-feed--never-updated` | A blogroll row for a feed that RiverWomp has no posts from. The row has no time and sorts last by **When**. Its title is muted and its tooltip says why: RiverWomp has not read the feed yet, could not read it (with the error), or read it and found no recent posts. |
| `.river-img--broken`         | A picture in a river item that failed to load. RiverWomp's CSS hides it.                                                                                                                                                                                                |
| `.river-icon--none`          | The neutral icon that a river shows for a feed with no icon of its own.                                                                                                                                                                                                 |
| `.river-item--clipped`       | A river item body that is taller than its box.                                                                                                                                                                                                                          |
| `.river-item--expanded`      | A river item body that the reader opened.                                                                                                                                                                                                                               |
| `.river-audio`               | The player of an audio enclosure, under the item's body.                                                                                                                                                                                                                |
| `.river-more`                | The **Show more** button under a clipped body.                                                                                                                                                                                                                          |

### Rename the classes from the first client

If your CSS was written for the client that came before these elements, as iheartrss.com's was, rename these classes:

| Old class              | New class            |
| ---------------------- | -------------------- |
| `.river-image--failed` | `.river-img--broken` |
| `.river__status`       | `.river-status`      |

## Show right-to-left languages

Feed titles and posts in a right-to-left language, such as Arabic or Hebrew, read from right to left on any page. The browser takes the direction of each one from its first letter. The layout around them does not change.

## Set the Content Security Policy

If your page sends a Content Security Policy, allow RiverWomp's server in these directives. Keep the sources that your own page needs.

```text
script-src https://river.wompland.com;
style-src https://river.wompland.com;
connect-src https://river.wompland.com wss://river.wompland.com;
img-src https:;
media-src https: http:;
```

- `script-src` and `style-src` load the modules and `river.css`.
- `connect-src` lets the elements call RiverWomp's API. The `wss:` source is for the blogroll's websocket. A page with only the river does not need it.
- `img-src https:` shows pictures in river items, which come from anywhere, and the river's feed icons, which come only from RiverWomp's server. The blogroll shows no pictures.
- `media-src https: http:` plays audio and video enclosures in river items. Chrome upgrades an `http:` picture to `https:` on an `https:` page, but it blocks an `http:` medium that `media-src` does not allow.

The policy needs no `'unsafe-inline'` and no `'unsafe-eval'`.

### Allow the `river` Trusted Types policy

If your page enforces Trusted Types, add the name `river` to the `trusted-types` directive, next to the policies that your page already uses:

```text
require-trusted-types-for 'script';
trusted-types river;
```

The blogroll writes no markup, so it needs no policy. The river puts item bodies into the page as markup, and on a page that enforces Trusted Types it does that through a policy named `river`. If the page refuses that name, the river shows each body as plain text.

## Set `server` only to a server you trust

Treat the `server` attribute as you treat a script tag. The RiverWomp server builds each item body from the feed and checks it against an HTML allowlist. The element trusts that check. The `river` policy passes on whatever markup the named server sends, and any script on the page can create the element or import its modules and name a server.

Set `server` only to a RiverWomp server that you trust as much as your own scripts. Before a body goes in, the element parses it in an inert document. If the body holds a script, a frame, an event handler or a `javascript:` URL, the element shows the body as plain text. RiverWomp's server never sends these, so this check catches only a broken server or an impostor. It is not a sanitizer.
