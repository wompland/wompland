/** Append-only. Each entry runs once, in order, inside a transaction. */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE lists (
    opml_url TEXT PRIMARY KEY,
    head_json TEXT NOT NULL DEFAULT '{}',
    etag TEXT,
    last_modified TEXT,
    when_checked TEXT,
    when_fetched TEXT,
    error_string TEXT
  );

  CREATE TABLE feeds (
    feed_url TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    html_url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    when_created TEXT NOT NULL,
    when_updated TEXT,
    pub_date TEXT,
    when_checked TEXT,
    when_last_listed TEXT NOT NULL,
    next_check_at TEXT NOT NULL,
    etag TEXT,
    last_modified TEXT,
    ct_errors INTEGER NOT NULL DEFAULT 0,
    ct_consecutive_errors INTEGER NOT NULL DEFAULT 0,
    error_string TEXT,
    fetched INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX feeds_next_check ON feeds(next_check_at);

  CREATE TABLE list_feeds (
    opml_url TEXT NOT NULL REFERENCES lists(opml_url) ON DELETE CASCADE,
    feed_url TEXT NOT NULL REFERENCES feeds(feed_url) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    html_url TEXT,
    description TEXT,
    PRIMARY KEY (opml_url, feed_url)
  );
  CREATE INDEX list_feeds_feed ON list_feeds(feed_url);

  CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feed_url TEXT NOT NULL REFERENCES feeds(feed_url) ON DELETE CASCADE,
    guid TEXT NOT NULL,
    title TEXT,
    link TEXT,
    description TEXT,
    pub_date TEXT NOT NULL,
    when_received TEXT NOT NULL,
    when_updated TEXT NOT NULL,
    enclosure_json TEXT,
    content_hash TEXT NOT NULL,
    UNIQUE (feed_url, guid)
  );
  CREATE INDEX items_feed_pub ON items(feed_url, pub_date DESC);
  CREATE INDEX items_pub ON items(pub_date DESC);

  CREATE TABLE subscriptions (
    resource_url TEXT PRIMARY KEY,
    protocol TEXT NOT NULL CHECK (protocol IN ('rsscloud', 'websub')),
    endpoint TEXT NOT NULL,
    topic TEXT NOT NULL,
    secret TEXT NOT NULL DEFAULT '',
    when_confirmed TEXT,
    expires_at TEXT,
    last_error TEXT
  );
  `,
  `
  -- Guids the TTL sweep removed. An undated item is stamped with the time it arrived,
  -- so without this it would come back as new on the first poll after its sweep.
  CREATE TABLE swept_items (
    feed_url TEXT NOT NULL REFERENCES feeds(feed_url) ON DELETE CASCADE,
    guid TEXT NOT NULL,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (feed_url, guid)
  );
  CREATE INDEX swept_items_seen ON swept_items(seen_at);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  -- What a feed advertises for push, so a feed that answers 304 can still be
  -- registered. Feeds fetched before this lose their validators: the next poll is a
  -- full fetch, which fills the column in.
  ALTER TABLE feeds ADD COLUMN push_json TEXT;
  UPDATE feeds SET etag = NULL, last_modified = NULL;
  `,
  `
  -- FeedLand's markdowntext and outline item fields, from the source.scripting.com
  -- namespace. Clearing the validators makes every feed's next poll a full fetch,
  -- which fills them in on items already stored.
  ALTER TABLE items ADD COLUMN markdowntext TEXT;
  ALTER TABLE items ADD COLUMN outline_json TEXT;
  UPDATE feeds SET etag = NULL, last_modified = NULL;
  `,
  `
  -- Which gate checked the row's markdowntext and outline_json, and for which content:
  -- the gate's fingerprint, a colon, and the row's content_hash at the time. A build
  -- that does not know this column leaves it NULL on insert and stale on update, and
  -- either way the row's fields are not served. See ItemRepository.
  ALTER TABLE items ADD COLUMN source_gate TEXT;
  `,
  `
  -- A list's own feed and include outlines, so a refresh that gets a 304 for the list
  -- can still refresh its includes. A list stored before this has none, and its
  -- validators are not sent until a full fetch fills the column in.
  ALTER TABLE lists ADD COLUMN entries_json TEXT;

  -- The last good copy of each document a list includes, with its validators and the
  -- error from its latest fetch. Rows for includes the list stopped using are deleted.
  CREATE TABLE list_includes (
    opml_url TEXT NOT NULL REFERENCES lists(opml_url) ON DELETE CASCADE,
    include_url TEXT NOT NULL,
    opml_json TEXT,
    etag TEXT,
    last_modified TEXT,
    when_checked TEXT NOT NULL,
    when_fetched TEXT,
    error_string TEXT,
    PRIMARY KEY (opml_url, include_url)
  );
  `,
  `
  -- The body <river-river> shows for each item, built and checked by the gate when the
  -- item is stored. It is served only while source_gate is the running gate's stamp.
  -- Rows stored before this have none, and Store gives their feeds a full fetch.
  ALTER TABLE items ADD COLUMN body_html TEXT;
  `,
  `
  -- Which gate last decided the row, and from which item as the feed sent it: the
  -- gate's fingerprint, a colon, and the item's input hash. When it is the running
  -- gate's, the gate does not render the same item again, and a missing body means it
  -- ran out of time on it. See FeedGate.check and ItemRepository.
  ALTER TABLE items ADD COLUMN gate_input TEXT;
  `,
  `
  -- The bytes body_html takes in a JSON response, so a river can sum them without
  -- reading the bodies it has no room for. Bodies stored before this have no count:
  -- they are dropped, with the gate's progress on them, and built again.
  ALTER TABLE items ADD COLUMN body_bytes INTEGER;
  UPDATE items SET body_html = NULL, gate_input = NULL WHERE body_html IS NOT NULL;
  `,
  `
  -- Rows stored before the parser held every field to its limit in src/parse/limits.ts.
  -- Code that reads rows trusts those limits now. Sizes are in bytes, at most three
  -- per character, so only rows that are surely over a limit are touched. No real
  -- item has a guid, link or enclosure that large, so those items are deleted, and
  -- their feeds lose their validators: one the feed still sends is stored again, within
  -- the limits, by its next full fetch. Lists and includes lose theirs too, so their
  -- next fetch is parsed again under the limits.
  CREATE TEMP TABLE oversized AS SELECT id, feed_url FROM items
    WHERE octet_length(guid) > 3 * 1024 OR octet_length(link) > 3 * 8192
      OR octet_length(json_extract(enclosure_json, '$.url')) > 3 * 8192
      OR octet_length(json_extract(enclosure_json, '$.type')) > 3 * 255;
  UPDATE feeds SET etag = NULL, last_modified = NULL
    WHERE feed_url IN (SELECT feed_url FROM oversized);
  DELETE FROM items WHERE id IN (SELECT id FROM oversized);
  DROP TABLE oversized;
  DELETE FROM swept_items WHERE octet_length(guid) > 3 * 1024;
  UPDATE feeds SET html_url = '', etag = NULL, last_modified = NULL
    WHERE octet_length(html_url) > 3 * 8192;
  UPDATE feeds SET push_json = NULL, etag = NULL, last_modified = NULL
    WHERE octet_length(push_json) > 3 * 4 * 8192;
  UPDATE lists SET etag = NULL, last_modified = NULL;
  UPDATE list_includes SET etag = NULL, last_modified = NULL;
  -- An error message can quote the document it failed on. See storedError.
  UPDATE feeds SET error_string = substr(error_string, 1, 999) || '…'
    WHERE octet_length(error_string) > 3 * 1000;
  UPDATE lists SET error_string = substr(error_string, 1, 999) || '…'
    WHERE octet_length(error_string) > 3 * 1000;
  UPDATE list_includes SET error_string = substr(error_string, 1, 999) || '…'
    WHERE octet_length(error_string) > 3 * 1000;
  `,
  `
  -- A push registration's error can quote the whole reply of the server a feed named.
  -- See storedError.
  UPDATE subscriptions SET last_error = substr(last_error, 1, 999) || '…'
    WHERE octet_length(last_error) > 3 * 1000;
  `,
  `
  -- The bytes an item's description, and its markdowntext and outline, take in a
  -- FeedLand response as JSON, so /getriver and /getfeeditems can sum them without
  -- reading the ones they have no room for. json_quote escapes as JSON.stringify does.
  -- Triggers keep the counts, so every build that writes items keeps them right,
  -- including a release from before these columns.
  ALTER TABLE items ADD COLUMN description_bytes INTEGER;
  ALTER TABLE items ADD COLUMN source_bytes INTEGER;
  UPDATE items SET
    description_bytes = octet_length(json_quote(coalesce(description, ''))),
    source_bytes = iif(markdowntext IS NULL, 0, octet_length(json_quote(markdowntext)))
      + coalesce(octet_length(outline_json), 0);
  CREATE TRIGGER items_count_insert AFTER INSERT ON items BEGIN
    UPDATE items SET
      description_bytes = octet_length(json_quote(coalesce(NEW.description, ''))),
      source_bytes = iif(NEW.markdowntext IS NULL, 0, octet_length(json_quote(NEW.markdowntext)))
        + coalesce(octet_length(NEW.outline_json), 0)
    WHERE id = NEW.id;
  END;
  CREATE TRIGGER items_count_update
    AFTER UPDATE OF description, markdowntext, outline_json ON items BEGIN
    UPDATE items SET
      description_bytes = octet_length(json_quote(coalesce(NEW.description, ''))),
      source_bytes = iif(NEW.markdowntext IS NULL, 0, octet_length(json_quote(NEW.markdowntext)))
        + coalesce(octet_length(NEW.outline_json), 0)
    WHERE id = NEW.id;
  END;
  `,
  `
  -- Descriptions are kept to MAX_STORED_HTML_LENGTH characters, 131,072, so FeedLand
  -- responses read their sizes from row headers, and /api/river sums bodies as it
  -- sends them. The counts and the triggers that kept them go. A description stored
  -- before its limit is kept as the parser keeps one: see storedMarkup. Its content_hash
  -- stays, and with it the gate's decision and body, which the gate built as text from
  -- a description that long. A description has no more characters than bytes, so only
  -- rows over in bytes are read.
  DROP TRIGGER items_count_insert;
  DROP TRIGGER items_count_update;
  ALTER TABLE items DROP COLUMN description_bytes;
  ALTER TABLE items DROP COLUMN source_bytes;
  ALTER TABLE items DROP COLUMN body_bytes;
  UPDATE items SET description = stored_markup(description)
    WHERE octet_length(description) > 131072;
  `,
  `
  -- When River last asked a hub or cloud server for this registration, so a restart
  -- keeps the hour between attempts that are not being confirmed.
  ALTER TABLE subscriptions ADD COLUMN last_attempt_at TEXT;
  -- Rows that only recorded a cloud protocol River does not speak.
  DELETE FROM subscriptions WHERE protocol = 'rsscloud' AND topic = '';
  -- WebSub rows registered at the callback without a token, which River no longer
  -- answers: subscribe again, at the tokened callback.
  UPDATE subscriptions SET when_confirmed = NULL, expires_at = NULL
    WHERE protocol = 'websub' AND secret NOT LIKE 'v2-%';
  `,
  `
  -- When each list is next fetched, as feeds.next_check_at. Every list is due at once.
  ALTER TABLE lists ADD COLUMN next_check_at TEXT NOT NULL DEFAULT '';
  `,
  `
  -- River renders markdowntext and outline_json itself, so nothing reads the gate's two
  -- stamps. Every feed's next poll is a full fetch. It stores the source fields the
  -- gate left out, so an item the gate rejected is marked updated, once. Store builds
  -- every body again when it next opens.
  ALTER TABLE items DROP COLUMN source_gate;
  ALTER TABLE items DROP COLUMN gate_input;
  UPDATE feeds SET etag = NULL, last_modified = NULL;
  `,
  `
  -- Who follows which OPML list. lists holds each URL that at least one river names.
  CREATE TABLE rivers (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    slug TEXT NOT NULL,
    opml_url TEXT NOT NULL,
    title TEXT,
    description TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (owner, slug)
  );
  CREATE INDEX rivers_by_opml_url ON rivers (opml_url);
  -- Every username AuthWomp has confirmed, with its latest holder.
  CREATE TABLE usernames (
    username TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL
  );
  CREATE INDEX usernames_by_owner ON usernames (owner, confirmed_at);
  `,
  `
  -- When a feed answered 410 Gone. River never checks a gone feed again, but keeps it
  -- and its items until it leaves every list and is swept.
  ALTER TABLE feeds ADD COLUMN gone_at TEXT;
  `,
  `
  -- Old URLs of feeds that moved with a permanent redirect, each naming the feed's URL
  -- now. Every alias names a feed row directly, never another alias.
  CREATE TABLE feed_aliases (
    alias_url TEXT PRIMARY KEY,
    feed_url TEXT NOT NULL REFERENCES feeds(feed_url) ON DELETE CASCADE
  );
  CREATE INDEX feed_aliases_feed ON feed_aliases(feed_url);
  `,
  `
  -- The parser once left numeric references such as &#038; in URLs, which broke them.
  -- Posts keep their guid and content_hash, which ParsedItem.undecoded still matches,
  -- so none comes back as new or changed. Store builds the bodies again.
  UPDATE items SET link = decoded_link(link) WHERE link LIKE '%&#%';
  UPDATE items
    SET enclosure_json = json_set(enclosure_json, '$.url', decoded_link(enclosure_json ->> '$.url'))
    WHERE enclosure_json LIKE '%&#%';
  UPDATE feeds SET html_url = decoded_link(html_url) WHERE html_url LIKE '%&#%';
  -- A list's next fetch is parsed again, for its head and its own copy of each feed.
  UPDATE lists SET etag = NULL, last_modified = NULL;
  UPDATE OR IGNORE list_includes SET include_url = decoded_link(include_url)
    WHERE include_url LIKE '%&#%';
  UPDATE list_includes SET etag = NULL, last_modified = NULL;

  -- A feed moves to its decoded URL with its lists and posts, as in FeedAliasRepository,
  -- and is fetched there at once. When that URL has a feed, the two become one.
  CREATE TEMP TABLE renamed AS
    SELECT f.feed_url AS old_url, coalesce(a.feed_url, decoded_feed_url(f.feed_url)) AS new_url
    FROM feeds f LEFT JOIN feed_aliases a ON a.alias_url = decoded_feed_url(f.feed_url)
    WHERE f.feed_url LIKE '%&#%';
  DELETE FROM renamed WHERE new_url IN (SELECT old_url FROM renamed);
  PRAGMA defer_foreign_keys = ON;
  UPDATE OR IGNORE list_feeds SET feed_url = r.new_url FROM renamed r WHERE feed_url = r.old_url;
  UPDATE OR IGNORE items SET feed_url = r.new_url FROM renamed r WHERE feed_url = r.old_url;
  UPDATE OR IGNORE swept_items SET feed_url = r.new_url FROM renamed r WHERE feed_url = r.old_url;
  UPDATE feed_aliases SET feed_url = r.new_url FROM renamed r WHERE feed_url = r.old_url;
  UPDATE OR IGNORE feeds SET feed_url = r.new_url, fetched = 0, gone_at = NULL, next_check_at = ''
    FROM renamed r WHERE feed_url = r.old_url;
  DELETE FROM feeds WHERE feed_url IN (SELECT old_url FROM renamed);
  INSERT OR REPLACE INTO feed_aliases (alias_url, feed_url) SELECT old_url, new_url FROM renamed;
  DROP TABLE renamed;
  `,
  `
  -- The parser once ignored links to OPML files, which it now reads as includes. Each
  -- list's next fetch is parsed again, so that lists stored before gain theirs.
  UPDATE lists SET etag = NULL, last_modified = NULL;
  UPDATE list_includes SET etag = NULL, last_modified = NULL;
  `,
  `
  -- The folders of the list that name each feed, as ListFolder in JSON. Lists stored
  -- before have none, and their next fetch is parsed again, for its folders.
  ALTER TABLE list_feeds ADD COLUMN folders_json TEXT NOT NULL DEFAULT '[]';
  UPDATE lists SET etag = NULL, last_modified = NULL;
  UPDATE list_includes SET etag = NULL, last_modified = NULL;
  `,
  `
  -- When each run of failed checks began, and for lists and includes how long it is, as
  -- feeds.ct_consecutive_errors. One already under way has no start, except for a feed
  -- whose only failure was the 410, and its count is the one failure that is known.
  ALTER TABLE feeds ADD COLUMN failing_since TEXT;
  UPDATE feeds SET failing_since = gone_at WHERE ct_consecutive_errors = 1;
  ALTER TABLE lists ADD COLUMN ct_consecutive_errors INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lists ADD COLUMN failing_since TEXT;
  UPDATE lists SET ct_consecutive_errors = 1 WHERE error_string IS NOT NULL;
  ALTER TABLE list_includes ADD COLUMN ct_consecutive_errors INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE list_includes ADD COLUMN failing_since TEXT;
  UPDATE list_includes SET ct_consecutive_errors = 1 WHERE error_string IS NOT NULL;
  `,
  `
  -- The icon of each site that a listed feed belongs to, by the site's origin. answered is
  -- 0 until River knows whether the site has one. After that, a null image means none.
  CREATE TABLE site_icons (
    site TEXT PRIMARY KEY,
    next_check_at TEXT NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    type TEXT,
    image BLOB
  );
  `,
  `
  -- The rivers only their owner may see. They have a table of their own, so that a version
  -- from before them, which shows every row of rivers to anyone, does not know them.
  -- made_by is the client id of the womp that made a river, or null for its owner.
  ALTER TABLE rivers ADD COLUMN made_by TEXT;
  CREATE TABLE private_rivers (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    slug TEXT NOT NULL,
    opml_url TEXT NOT NULL,
    title TEXT,
    description TEXT,
    created_at TEXT NOT NULL,
    made_by TEXT,
    UNIQUE (owner, slug)
  );
  CREATE INDEX private_rivers_by_opml_url ON private_rivers (opml_url);
  CREATE VIEW all_rivers AS
    SELECT id, owner, slug, opml_url, title, description, created_at, made_by,
           0 AS is_private, rowid AS position
    FROM rivers
    UNION ALL
    SELECT id, owner, slug, opml_url, title, description, created_at, made_by, 1, rowid
    FROM private_rivers;
  -- 1 when a public list named the address that moved. Until then only the lists of
  -- private rivers did, and where it went is for their owners alone.
  ALTER TABLE feed_aliases ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1;
  `,
  `
  -- Which lists rows hold a private list, read with RiverWomp's own token: whose it is, and at
  -- which address. Their opml_url is a key that is no address, so a version from before this
  -- finds no river that names them and deletes them when it starts.
  CREATE TABLE private_lists (
    list_key TEXT PRIMARY KEY REFERENCES lists(opml_url) ON DELETE CASCADE,
    address TEXT NOT NULL,
    owner TEXT NOT NULL,
    UNIQUE (address, owner)
  );
  -- The lists that only one person may see.
  CREATE VIEW own_lists AS
    SELECT owner, opml_url FROM private_rivers
    UNION ALL
    SELECT owner, list_key FROM private_lists;
  `,
  `
  -- What another womp needs to copy the posts of a river and miss none. ChangeRepository reads
  -- it. Triggers write it, so what a version from before this does after a rollback counts too.
  --
  -- latest is the number of the last change. Each change gets the next one, and so does each new
  -- feed for its id. The removals up to removals_forgotten_to are not known any more.
  CREATE TABLE changes (
    latest INTEGER NOT NULL,
    removals_forgotten_to INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO changes (latest) SELECT max(
    (SELECT coalesce(max(id), 0) FROM items), (SELECT coalesce(max(rowid), 0) FROM feeds));

  -- A feed keeps its id when its URL changes. Every feed's next check reads all of it, for the
  -- authors.
  ALTER TABLE feeds ADD COLUMN id INTEGER;
  UPDATE feeds SET id = rowid, etag = NULL, last_modified = NULL;
  CREATE TRIGGER feed_is_new AFTER INSERT ON feeds BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE feeds SET id = (SELECT latest FROM changes) WHERE feed_url = NEW.feed_url;
  END;

  -- change_id is the last change to a post that a reader can see.
  ALTER TABLE items ADD COLUMN author TEXT;
  ALTER TABLE items ADD COLUMN change_id INTEGER NOT NULL DEFAULT 0;
  UPDATE items SET change_id = id;
  CREATE INDEX items_feed_change ON items(feed_url, change_id);
  CREATE TRIGGER item_is_new AFTER INSERT ON items BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE items SET change_id = (SELECT latest FROM changes) WHERE id = NEW.id;
  END;
  -- A feed that moves changes feeds.feed_url first, and its posts are not changed by that. When
  -- the old URL still has a feed, the post went to another one.
  CREATE TRIGGER item_changed
    AFTER UPDATE OF title, author, link, description, enclosure_json, pub_date, feed_url ON items
    WHEN NEW.title IS NOT OLD.title OR NEW.author IS NOT OLD.author OR NEW.link IS NOT OLD.link
      OR NEW.description IS NOT OLD.description OR NEW.enclosure_json IS NOT OLD.enclosure_json
      OR NEW.pub_date <> OLD.pub_date
      OR (NEW.feed_url <> OLD.feed_url
        AND EXISTS (SELECT 1 FROM feeds WHERE feed_url = OLD.feed_url))
  BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE items SET change_id = (SELECT latest FROM changes) WHERE id = NEW.id;
  END;

  -- joined is the change that put the feed on the list. It brings the posts the feed has by then.
  ALTER TABLE list_feeds ADD COLUMN joined INTEGER NOT NULL DEFAULT 0;
  CREATE TRIGGER feed_joined_list AFTER INSERT ON list_feeds BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE list_feeds SET joined = (SELECT latest FROM changes)
      WHERE opml_url = NEW.opml_url AND feed_url = NEW.feed_url;
  END;
  -- Two feeds became one, so the list has another feed now. See item_changed.
  CREATE TRIGGER feed_replaced_on_list AFTER UPDATE OF feed_url ON list_feeds
    WHEN EXISTS (SELECT 1 FROM feeds WHERE feed_url = OLD.feed_url)
  BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE list_feeds SET joined = (SELECT latest FROM changes)
      WHERE opml_url = NEW.opml_url AND feed_url = NEW.feed_url;
  END;

  CREATE TABLE removed_items (
    change_id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL,
    feed_url TEXT NOT NULL,
    removed_at TEXT NOT NULL
  );
  CREATE INDEX removed_items_feed ON removed_items(feed_url, change_id);
  CREATE TRIGGER item_removed AFTER DELETE ON items BEGIN
    UPDATE changes SET latest = latest + 1;
    INSERT INTO removed_items (change_id, item_id, feed_url, removed_at)
      SELECT latest, OLD.id, OLD.feed_url, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM changes;
  END;
  -- Every move of a feed ends with an alias, and the lists have the feed under its new URL then.
  CREATE TRIGGER feed_moved AFTER INSERT ON feed_aliases BEGIN
    UPDATE removed_items SET feed_url = NEW.feed_url WHERE feed_url = NEW.alias_url;
  END;
  `,
  `
  -- The full text of a post for the womps that copy it, when the description is not it. Every
  -- feed's next check reads all of it, which fills this in on the posts still in the feed.
  ALTER TABLE items ADD COLUMN content TEXT;
  UPDATE feeds SET etag = NULL, last_modified = NULL;

  -- As before, and content is something that a reader can see.
  DROP TRIGGER item_changed;
  CREATE TRIGGER item_changed
    AFTER UPDATE OF title, author, link, description, content, enclosure_json, pub_date, feed_url
    ON items
    WHEN NEW.title IS NOT OLD.title OR NEW.author IS NOT OLD.author OR NEW.link IS NOT OLD.link
      OR NEW.description IS NOT OLD.description OR NEW.content IS NOT OLD.content
      OR NEW.enclosure_json IS NOT OLD.enclosure_json OR NEW.pub_date <> OLD.pub_date
      OR (NEW.feed_url <> OLD.feed_url
        AND EXISTS (SELECT 1 FROM feeds WHERE feed_url = OLD.feed_url))
  BEGIN
    UPDATE changes SET latest = latest + 1;
    UPDATE items SET change_id = (SELECT latest FROM changes) WHERE id = NEW.id;
  END;
  -- A version from before this changes the description alone, and the full text is then an old
  -- one. ItemRepository stores the full text after the description.
  CREATE TRIGGER content_is_old AFTER UPDATE OF description ON items
    WHEN NEW.description IS NOT OLD.description AND NEW.content IS NOT NULL
  BEGIN
    UPDATE items SET content = NULL WHERE id = NEW.id;
  END;
  `,
  `
  -- The parser once left numeric references such as &#34; in the HTML of posts, which broke
  -- their pictures and links. Every feed's next check reads all of it, which repairs the posts
  -- still in the feed.
  UPDATE feeds SET etag = NULL, last_modified = NULL;
  `,
  `
  -- The parser once could not read a date with a numeric reference, such as &#43;0000. Every
  -- feed's next check reads all of it, which dates the posts still in the feed.
  UPDATE feeds SET etag = NULL, last_modified = NULL;
  `,
  `
  -- A post or a feed dated ahead of when River saw it stayed on top until that time came.
  UPDATE items SET pub_date = when_received WHERE pub_date > when_received;
  UPDATE feeds SET pub_date = min(pub_date, when_checked),
    when_updated = min(when_updated, when_checked) WHERE when_checked IS NOT NULL;

  -- What a swept item was, to tell whether one with a new date is the same. NULL on the ones
  -- swept before this, which had no date.
  ALTER TABLE swept_items ADD COLUMN content_hash TEXT;
  `,
];
