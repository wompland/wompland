import type { UserId } from '../../core/ids.ts';
import { AccountStore } from './accounts.ts';
import { AgentGrantStore } from './agent-grants.ts';
import { ClientDocumentStore } from './client-documents.ts';
import { ClientStore } from './clients.ts';
import { ConnectionStore } from './connections.ts';
import { Database } from './database.ts';
import { EmailSendStore } from './email-sends.ts';
import { EmailTemplateStore } from './email-templates.ts';
import { GrantStore } from './grants.ts';
import { GroupStore } from './groups.ts';
import { SessionStore } from './sessions.ts';
import { SigningKeyStore } from './signing-keys.ts';
import { TemplateSendStore } from './template-sends.ts';
import { TicketStore } from './tickets.ts';

/** Everything AuthWomp keeps, in one SQLite file. Every row is parsed on the way out. */
export class Store {
  readonly accounts: AccountStore;
  readonly groups: GroupStore;
  readonly clients: ClientStore;
  readonly clientDocuments: ClientDocumentStore;
  readonly sessions: SessionStore;
  readonly grants: GrantStore;
  readonly connections: ConnectionStore;
  readonly agentGrants: AgentGrantStore;
  readonly tickets: TicketStore;
  readonly emailSends: EmailSendStore;
  readonly emailTemplates: EmailTemplateStore;
  readonly templateSends: TemplateSendStore;
  readonly signingKeys: SigningKeyStore;
  readonly #db: Database;

  /** `now` returns milliseconds since the epoch; tests pass a clock they control. */
  constructor(path: string, now: () => number = Date.now) {
    this.#db = new Database(path, now);
    this.accounts = new AccountStore(this.#db);
    this.groups = new GroupStore(this.#db);
    this.clients = new ClientStore(this.#db);
    this.clientDocuments = new ClientDocumentStore(this.#db);
    this.sessions = new SessionStore(this.#db);
    this.grants = new GrantStore(this.#db);
    this.connections = new ConnectionStore(this.#db);
    this.agentGrants = new AgentGrantStore(this.#db);
    this.tickets = new TicketStore(this.#db);
    this.emailSends = new EmailSendStore(this.#db);
    this.emailTemplates = new EmailTemplateStore(this.#db);
    this.templateSends = new TemplateSendStore(this.#db);
    this.signingKeys = new SigningKeyStore(this.#db);
    this.groups.addStartingGroups();
  }

  /** Blocks the account, signs it out of AuthWomp and every app, and disconnects its apps. */
  blockAccount(id: UserId): void {
    this.#db.transaction(() => {
      this.accounts.block(id);
      this.#signOutEverywhere(id);
    });
  }

  /**
   * Deletes the account and everything keyed to it. The apps and email
   * templates it created stay, credited to `heir`, so that every creator is
   * someone who still has an account.
   */
  deleteAccount(id: UserId, heir: UserId): void {
    this.#db.transaction(() => {
      this.#signOutEverywhere(id);
      this.tickets.deleteFor(id);
      this.templateSends.forgetAllFor(id);
      this.clients.reassignCreator(id, heir);
      this.emailTemplates.reassignCreator(id, heir);
      this.accounts.delete(id);
    });
  }

  #signOutEverywhere(id: UserId): void {
    this.sessions.deleteAllFor(id);
    this.grants.revokeAllFor(id);
    this.connections.disconnectAllFor(id);
    this.agentGrants.endAllFor(id);
  }

  close(): void {
    this.#db.close();
  }
}
