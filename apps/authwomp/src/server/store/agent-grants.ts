import { log } from '@wompland/telemetry';
import type { AgentGrant } from '../../core/agent.ts';
import type { UserId } from '../../core/ids.ts';
import { hashToken, randomToken, successorOf } from '../../core/ids.ts';
import type { Database } from './database.ts';
import type { StoredAgentGrant } from './rows.ts';
import { agentGrantRowSchema } from './rows.ts';

const DAY = 24 * 60 * 60 * 1000;
/** A grant that is not used for this long ends. An agent that signs in again leaves its old one behind. */
export const AGENT_GRANT_LIFETIME_MS = 90 * DAY;
/** How long a replaced refresh token still works, for an agent that did not get the answer. */
export const RENEWAL_GRACE_MS = 60_000;

export type AgentGrantDraft = Pick<
  AgentGrant,
  'userId' | 'clientId' | 'resource' | 'wompScopes'
> & {
  /** The code it came from. Using that code again ends the grant. */
  codeHash: string;
};

/**
 * What people let agents do, one row for each time they agreed. Agents have no secret, so each
 * use of a refresh token replaces it, and an old one that comes back ends the grant (RFC 9700).
 * A refresh token is the id of its grant, a dot and a secret. Only hashes are stored.
 */
export class AgentGrantStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Stores the grant and returns its first refresh token. */
  create(draft: AgentGrantDraft): string {
    this.#db.deleteExpired();
    const id = randomToken(16);
    const token = `${id}.${randomToken()}`;
    this.#db
      .prepare(
        `INSERT INTO agent_grants (id, user_id, client_id, resource, womp_scopes, token_hash,
           renewal_key, renewed_at, code_hash, connected_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        draft.userId,
        draft.clientId,
        draft.resource,
        JSON.stringify(draft.wompScopes),
        hashToken(token),
        randomToken(),
        this.#db.now(),
        draft.codeHash,
        this.#db.timestamp(),
        this.#db.now() + AGENT_GRANT_LIFETIME_MS,
      );
    return token;
  }

  /** The grant of a refresh token. One that was replaced too long ago has leaked, so it ends the grant. */
  findByToken(token: string): AgentGrant | undefined {
    const stored = this.#find(token);
    if (stored === undefined) return undefined;
    if (this.#stateOf(token, stored) !== 'stale') return stored.grant;
    const { id, userId, clientId } = stored.grant;
    log.warn(`An old refresh token of ${clientId} came back, so its grant was ended`);
    this.end(userId, id);
    return undefined;
  }

  /**
   * Replaces a refresh token that `findByToken` found, and returns the next one. A token that was
   * replaced a moment ago gets the same answer again, so a lost answer costs nobody the grant.
   */
  renew(token: string): string {
    const stored = this.#find(token);
    if (stored === undefined) throw new Error('No agent has this refresh token');
    const { id } = stored.grant;
    const next = `${id}.${successorOf(token, stored.renewalKey)}`;
    if (this.#stateOf(token, stored) === 'current') {
      this.#db
        .prepare(
          `UPDATE agent_grants SET token_hash = ?, previous_hash = ?, renewed_at = ?,
             last_used_at = ?, expires_at = ?
           WHERE id = ?`,
        )
        .run(
          hashToken(next),
          stored.tokenHash,
          this.#db.now(),
          this.#db.timestamp(),
          this.#db.now() + AGENT_GRANT_LIFETIME_MS,
          id,
        );
    }
    return next;
  }

  /** Everything the person let agents do, the newest first. */
  listFor(userId: UserId): AgentGrant[] {
    return this.#db
      .prepare(
        'SELECT * FROM agent_grants WHERE user_id = ? AND expires_at > ? ORDER BY connected_at DESC',
      )
      .all(userId, this.#db.now())
      .map((row) => agentGrantRowSchema.parse(row).grant);
  }

  end(userId: UserId, id: string): void {
    this.#db.prepare('DELETE FROM agent_grants WHERE user_id = ? AND id = ?').run(userId, id);
  }

  endAllFor(userId: UserId): void {
    this.#db.prepare('DELETE FROM agent_grants WHERE user_id = ?').run(userId);
  }

  #find(token: string): StoredAgentGrant | undefined {
    const [id = ''] = token.split('.');
    const row = this.#db
      .prepare('SELECT * FROM agent_grants WHERE id = ? AND expires_at > ?')
      .get(id, this.#db.now());
    return row === undefined ? undefined : agentGrantRowSchema.parse(row);
  }

  #stateOf(token: string, stored: StoredAgentGrant): 'current' | 'just_replaced' | 'stale' {
    const hash = hashToken(token);
    if (hash === stored.tokenHash) return 'current';
    const isRecent = this.#db.now() - stored.renewedAt <= RENEWAL_GRACE_MS;
    return hash === stored.previousHash && isRecent ? 'just_replaced' : 'stale';
  }
}
