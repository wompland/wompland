# OpmlWomp's API

Another womp reads and changes a person's lists here, for that person. The types of every
request and answer are in `@wompland/domain`, under the names given below.

## Calling it

Call it with `@wompland/oidc-client`, which gets a token from AuthWomp and sends it:

```ts
const opmlWomp = signIn.destination(config.opmlWompUrl);
const read = opmlWomp.forPerson(grant, 'opmlwomp.lists.read');
const { lists } = (await (await read('/api/lists')).json()) as {
  lists: OpmlListSummary[];
};
```

`GET` needs the scope `opmlwomp.lists.read`. Sharing needs `opmlwomp.lists.share`, and everything
else `opmlwomp.lists.write`. None includes another. Bodies are JSON, up to 64 KB. No answer may be cached.

| Request                                   | Body                  | Answer                         |
| ----------------------------------------- | --------------------- | ------------------------------ |
| `GET /api/lists`                          |                       | `{ lists: OpmlListSummary[] }` |
| `POST /api/lists`                         | `NewOpmlList`         | `OpmlListContents`             |
| `GET /api/lists/:id`                      |                       | `OpmlListContents`             |
| `POST /api/lists/:id/shares`              | `NewOpmlListShare`    | `SharedWithWomp`               |
| `POST /api/lists/:id/feeds`               | `NewOpmlListFeed`     | `OpmlListAddition`             |
| `PATCH /api/lists/:id/feeds/:feedId`      | `OpmlListFeedChanges` | `OpmlListFeed`                 |
| `DELETE /api/lists/:id/feeds/:feedId`     |                       | 204                            |
| `POST /api/lists/:id/folders`             | `{ title }`           | `OpmlListFolder`               |
| `PATCH /api/lists/:id/folders/:folderId`  | `{ title }`           | `OpmlListFolder`               |
| `DELETE /api/lists/:id/folders/:folderId` |                       | 204                            |

A request that makes something answers 201. One that finds it there already answers 200, with
the same body.

## Ids

Lists, feeds, folders and included lists each have an id that never changes. A rename or a move
keeps it. A feed that is removed and added again gets a new one. A list's `url` changes with its
slug and with its owner's username, so store the id.

## Private lists

`private` says whether a list is private, and `sharedWith` which womps may read it while it is. To
make a private list, send `"private": true` with its title. No request makes an existing list public
or private. Only its owner does that, on OpmlWomp's page.

```http
POST /api/lists/6f1c.../shares

{ "url": "https://river.wompland.com" }
```

This lets the womp at that address read the list. The answer is 201, or 200 when that womp could
already. OpmlWomp can share only with womps in its settings, and answers `unknown-womp` for any
other. A share of a public list counts once the list is private. Only the owner ends a share, on
OpmlWomp's page.

The womp then reads the list at its `url`, as
[docs/authorization.md](../../../docs/authorization.md#an-app-reading-a-private-list) describes.

## Adding a feed

```http
POST /api/lists/6f1c.../feeds

{ "address": "example.com", "folder": { "title": "News" } }
```

The address can be of a feed, a site, a YouTube channel or another list, as on OpmlWomp's own
page. Looking can take up to 20 seconds. The answer's `kind` says what came of it:

| `kind`    | What happened                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------- |
| `feed`    | There is one feed. `feed` is the one in the list, with its id and address                       |
| `include` | The address is an OPML list, and this list now includes it. It is in no folder                  |
| `choices` | There are several feeds, and nothing was added. Ask again with the `feedUrl` of each one to add |

`outcome` is `added` when it is new to the list and `kept` when nothing changed. `filed` is for a
feed that was in the list in no folder, and that is now in the one asked for.

- `folder` is `{ "id": ... }` or `{ "title": ... }`. A title that the list does not have makes the
  folder, in the same step.
- **A feed that is already in another folder stays there.** Its `folderId` says where. Move it with
  `PATCH`.
- An address that is already a feed in the list is not looked up again, so this also works while
  the site is down.

## Changing and removing

- `PATCH` on a feed changes only the fields it is given. `"folder": null` takes the feed out of its
  folder.
- Deleting a folder keeps its feeds in the list, in no folder.
- Every request can be sent again. Deleting what is gone answers 204. Creating a folder with a title
  that the list has gives that folder. Creating a list with the title and slug of one that the
  person has gives that list, when both are public or both are private. Otherwise the answer is
  `taken`, so a womp never fills a public list that it takes for a private one.
- A request that changes nothing does not tell the readers of the list.

Included lists can only be read and added here. Their feeds are not in the answer: fetch them from
`url`.

## When it refuses

The body is an `OpmlListRefusal`: `error`, a word for the code, and `message`, a sentence for the
person.

| Status | `error`                                          | When                                                                 |
| ------ | ------------------------------------------------ | -------------------------------------------------------------------- |
| 400    | `invalid-request`                                | A field is missing or wrong, or a title is blank                     |
| 404    | `no-such-list`, `no-such-feed`, `no-such-folder` | It does not exist, or belongs to someone else                        |
| 409    | `taken`                                          | Another list of the person has the slug, or another folder the title |
| 409    | `list-full`                                      | A list holds 5,000 feeds, 500 folders and 50 included lists          |
| 413    | `too-large`                                      | The body is over 64 KB                                               |
| 422    | `nothing-found`                                  | No feed was found at the address, or it could not be reached         |
| 422    | `includes-itself`                                | The address is that of the list itself                               |
| 422    | `unknown-womp`                                   | OpmlWomp cannot share lists with the womp at that address            |
| 500    | `failed`                                         | OpmlWomp is at fault                                                 |

A token that is not good answers 401, one without the scope 403, and 503 means that OpmlWomp cannot
check tokens now. These have a body of another form. See
[docs/authorization.md](../../../docs/authorization.md).
