# @wompland/sqlite

A thin query layer over `node:sqlite` for womps that keep their data in one SQLite file.

```ts
import { Database } from '@wompland/sqlite';

const db = new Database('data/womp.db', { migrations: MIGRATIONS });
const row = db.get('SELECT title FROM lists WHERE id = ?', id);
db.transaction(() => {
  db.run('DELETE FROM lists WHERE id = ?', id);
});
```

- `migrations` are SQL scripts. Each runs once, in order and in a transaction of
  its own, when the file is opened. Add new ones to the end, and never change one
  that has shipped.
- `textFunctions` are functions that migrations can call on a column, by name.
- `{ readOnly: true }` opens a file as it is, also while a womp writes to it, and
  runs no migrations.
- A `transaction` inside another one joins it.

AuthWomp does not use this package. It adds tables and columns without numbered
migrations, and dates its rows by a clock that tests control.
