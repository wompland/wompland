# RiverWomp's API

Another womp makes, reads and removes a person's rivers here, for that person. The types of
every request and answer are in `@wompland/domain`, under the names given below.

## Calling it

Call it with `@wompland/oidc-client`, which gets a token from AuthWomp and sends it:

```ts
const riverWomp = signIn.destination(config.riverWompUrl);
const write = riverWomp.forPerson(grant, 'riverwomp.rivers.write');
const response = await write('/api/rivers', {
  method: 'POST',
  body: JSON.stringify({ listUrl } satisfies NewRiver),
});
const river = (await response.json()) as RiverSummary;
```

`GET` needs the scope `riverwomp.rivers.read`. Everything else needs `riverwomp.rivers.write`.
Neither includes the other. Bodies are JSON, up to 64 KB. No answer may be cached.

| Request                  | Body       | Answer                       |
| ------------------------ | ---------- | ---------------------------- |
| `GET /api/rivers`        |            | `{ rivers: RiverSummary[] }` |
| `POST /api/rivers`       | `NewRiver` | `RiverSummary`               |
| `GET /api/rivers/:id`    |            | `RiverSummary`               |
| `DELETE /api/rivers/:id` |            | 204                          |

A river's `id` never changes. Its `url` changes with its slug and with its owner's username, so
store the id. `url` is a page for the person: a private river's page opens only when they are
signed in to RiverWomp.

## Making a river

```http
POST /api/rivers

{ "listUrl": "https://opml.wompland.com/l/ada/reading.opml", "title": "Reading" }
```

**One river for each list.** A person who already has a river for exactly this address keeps it as
it is, and the answer is that river. With several, it is the oldest.

| Status | What happened                                               |
| ------ | ----------------------------------------------------------- |
| 201    | This call made the river. It is private                     |
| 200    | The person had it. `private` says whether anyone can see it |

- `title` and `description` are for a new river only. Without them it shows the list's own.
- Its slug is made from the title, or else from the address.
- RiverWomp reads the list before it answers, unless that takes more than 5 seconds. Until it is read,
  the title is the list's address, unless one was given.
- No request makes a river public. The person does that on RiverWomp's own page, except for a river of
  their own private list, which is always private.

## Whether RiverWomp can read the list

`list` says how the latest reading went. `POST` makes the river in every case, and the river starts
to work when the list can be read.

| `list.state` | What it means                                                                            |
| ------------ | ---------------------------------------------------------------------------------------- |
| `read`       | The river shows the list                                                                 |
| `unread`     | RiverWomp has not read it yet. Ask again soon                                            |
| `not-found`  | OpmlWomp has no list there that RiverWomp may read for this person. The river shows none |
| `failed`     | Something else went wrong. The river shows what it had, and RiverWomp tries again        |

`not-found` and `failed` have a `message` for the person. `not-found` is the same for a list that does
not exist, one that is not shared with RiverWomp, and someone else's private one.

To make a river of a private list, first share it with RiverWomp through OpmlWomp's API, then send
`POST /api/rivers`. The answer already has the list read. For a river that was made earlier, send the
same request again: it reads the list again unless its `state` is `read`.

## Removing a river

Only the womp that made a river can remove it, and only while it is private. `removable` says
whether the womp that asks can. A river stops being the womp's when the person makes it public or
gives it another list.

Every request can be sent again. Removing a river that is gone answers 204, and so does one that
belongs to someone else, which stays.

## Whose name it shows

RiverWomp shows the person which womp made a river, such as **Private, used by ReaderWomp**, and
`madeBy` has that name. It keeps the `client_id` of the token, which AuthWomp vouches for, and takes
the name from its own settings. A womp that is not in them goes by the host it is registered at, or
else as "another app". A womp cannot choose what it is called here.

## Icons

`GET /api/icon?url=<feed URL>` gives the icon of a feed's site. It needs no token for a feed that a
public river has. With a token for `riverwomp.rivers.read` it also gives those of the person's
private rivers, and only the person's browser may keep them. It answers 200 with the image, 204 when
the site has none, 202 when RiverWomp does not know yet, and 404 for any other feed.

## When it refuses

The body is a `RiverRefusal`: `error`, a word for the code, and `message`, a sentence for the
person.

| Status | `error`           | When                                                                  |
| ------ | ----------------- | --------------------------------------------------------------------- |
| 400    | `invalid-request` | A field is missing or wrong, such as an address with a password in it |
| 404    | `no-such-river`   | It does not exist, or belongs to someone else                         |
| 409    | `not-removable`   | The womp did not make the river, or it is not private any more        |
| 413    | `too-large`       | The body is over 64 KB                                                |
| 500    | `failed`          | RiverWomp is at fault                                                 |

A token that is not good answers 401, one without the scope 403, and 503 means that RiverWomp cannot
check tokens now. These have a body of another form. See
[docs/authorization.md](../../../docs/authorization.md).
