# PinWomp architecture

PinWomp keeps the pages a person wants to find again. A saved page is a pin. It has an
address, a title, a description, tags and whether the person still wants to read it.
PinWomp does what [PinSquirrel](https://github.com/andrewshell/pinsquirrel) did, on the
packages that the other womps use.

## Signing in

Someone already signed in to AuthWomp is signed in when they open PinWomp, through the silent
sign-in of `@wompland/oidc-client`. A page load without a session asks AuthWomp each time, and
anyone it does not know sees the homepage.

## Pins and tags

`src/pin.ts` says what can be a pin, in one function. The form, an import and an agent all
go through it. A person has at most one pin of an address. Only http and https addresses are
taken, because the list links to them and a `javascript:` address would run there.

Deleting a pin and merging tags cannot be undone, so each first has a page that says what will
change. After a change, a short-lived cookie has the next list say what was done (`src/http/notice.ts`).

A tag is a name on pins, in lower case. It has no row of its own, so a tag that no pin has
does not exist, and nothing has to clean up. Renaming a tag is merging it into a new one.

## Two shelves

A pin is on the ordinary shelf or the private one. A list shows one shelf and says nothing of
the other. Private pins are also left out of the tag cloud, the suggestions on the ordinary
form, exports and everything agents see.

Every query takes a `PinScope`, which names the owner and can name a shelf.
`src/db/scope.ts` turns it into the condition, so a query cannot forget whose pins it is about.
These look at both shelves:

- Saving, since an address can be saved only once.
- The form's check whether an address is saved.
- An import, for the same reason. It can give a private pin an earlier date.
- The suggestions on the private form.
- Merging tags on the web, which its page says.

Private pins only stay out of sight. They have no second lock, and they are not encrypted.

## Finding pins

The address of a list says what it shows (`src/pin-query.ts`), so it can be bookmarked and the
back button works. Anything wrong in it counts as not said. Edit and delete links carry it
along, which leads the person back to the same list.

Every word of a search has to be in the address, title, description or a tag. Case and accents
do not count. The search reads all pins of the person. With 20,000 pins that took 0.1 seconds on
a laptop, so there is no index for it.

## Reading pages

When someone types an address, the form's script asks PinWomp for the title and description of
the page. PinWomp fetches it with `@wompland/outbound`, which refuses private networks. What the
person typed meanwhile stays. The form works without its script, but then fills in nothing.

The bookmarklet opens the form with the details of the page, which PinWomp then does not have to
fetch. It is a link to drag. The Content Security Policy keeps it from running on PinWomp itself.

## Pinboard

`src/pinboard.ts` reads and writes the JSON of Pinboard. An import adds what the person does not
have. It changes only the date of a pin they have, to the earlier one, so importing a file twice
does no harm. Imported pins are never private, because `shared: "no"` is the default of many
Pinboard accounts. An export has `shared: "no"` on each pin, so that Pinboard does not publish them.

Spaces separate tags in the file. A tag with a space comes back as two, and so does one with a comma.
What is too long is cut, so that it does not keep a pin out.

## Agents

An agent such as Claude connects at `/mcp`, as [docs/agents.md](../../docs/agents.md) describes.
`pinwomp.pins.read` gives it the tools that find pins and tags, and `pinwomp.pins.write` those that
change them. Agents never see or change private pins. When an agent saves an address that is a
private pin, it hears only that the person keeps it out of sight.

## Who owns what

Pins belong to the AuthWomp account id. Someone else's pin answers 404, as does a pin on the other
shelf.
