import { decodedFeedUrl } from '../parse/decoded-url.ts';
import type { Problem } from '../types.ts';
import { nullableString, type Database, type Row } from './database.ts';

/** Checks in a row that must fail before River calls an address broken. */
export const FAILURES_TO_REPORT = 5;

/** What a list or include stores when it answered 410 Gone. */
export const LIST_GONE_ERROR = 'HTTP 410';

/** What River knows to be wrong with addresses, whoever follows them. */
export class ProblemRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** The problems of these addresses. A healthy address and an unknown one both have none. */
  forUrls(urls: string[]): Problem[] {
    const asked = JSON.stringify([...new Set(urls)]);
    return [...this.feedProblems(asked), ...this.listProblems(asked)];
  }

  private feedProblems(asked: string): Problem[] {
    return this.db
      .all(
        `SELECT asked.value AS url, alias.feed_url AS moved_to, f.gone_at, f.error_string,
                f.ct_consecutive_errors, f.failing_since,
                EXISTS (SELECT 1 FROM list_feeds lf WHERE lf.feed_url = f.feed_url) AS is_polled
         FROM json_each(?) asked
         LEFT JOIN feed_aliases alias ON alias.alias_url = asked.value
         JOIN feeds f ON f.feed_url = coalesce(alias.feed_url, asked.value)`,
        asked,
      )
      .flatMap(problemsOfFeed);
  }

  /** Each list keeps its own row for a document it includes, and a river can name it too. */
  private listProblems(asked: string): Problem[] {
    const newestFirst = this.db.all(
      `SELECT * FROM (
         SELECT include_url AS url, when_checked, error_string, ct_consecutive_errors, failing_since
         FROM list_includes
         UNION ALL
         SELECT opml_url, when_checked, error_string, ct_consecutive_errors, failing_since
         FROM lists WHERE when_checked IS NOT NULL
       )
       WHERE url IN (SELECT value FROM json_each(?))
       ORDER BY when_checked DESC, ct_consecutive_errors`,
      asked,
    );
    return [...Map.groupBy(newestFirst, (row) => row.url as string).values()].flatMap(
      problemsOfList,
    );
  }
}

/** A feed that no list names is not polled, so its last failures say nothing about today. */
function problemsOfFeed(row: Row): Problem[] {
  const url = row.url as string;
  if (row.gone_at !== null) {
    return [{ url, readAs: 'feed', kind: 'gone', since: nullableString(row.failing_since) }];
  }
  const movedTo = nullableString(row.moved_to);
  const isMove = movedTo !== null && movedTo !== decodedFeedUrl(url);
  return [
    ...(isMove ? [{ url, readAs: 'feed', kind: 'moved', movedTo } as const] : []),
    ...(row.is_polled === 1 ? failing({ url, readAs: 'feed' }, row) : []),
  ];
}

/** The newest check says whether the list is broken, and the longest run says for how long. */
function problemsOfList(newestFirst: Row[]): Problem[] {
  const [newest] = newestFirst;
  if (newest === undefined || failuresOf(newest) === 0) return [];
  const longest = newestFirst.reduce((a, b) => (failuresOf(b) > failuresOf(a) ? b : a));
  const list = { url: newest.url as string, readAs: 'list' } as const;
  if (newest.error_string === LIST_GONE_ERROR) {
    return [{ ...list, kind: 'gone', since: nullableString(longest.failing_since) }];
  }
  return failing(list, { ...longest, error_string: newest.error_string ?? null });
}

function failing(address: Pick<Problem, 'url' | 'readAs'>, row: Row): Problem[] {
  const failures = failuresOf(row);
  if (failures < FAILURES_TO_REPORT) return [];
  return [
    {
      ...address,
      kind: 'failing',
      error: nullableString(row.error_string) ?? '',
      failures,
      since: nullableString(row.failing_since),
    },
  ];
}

const failuresOf = (row: Row) => row.ct_consecutive_errors as number;
