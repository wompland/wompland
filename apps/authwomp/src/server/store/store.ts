import { AccountStore } from './accounts.ts';
import { ClientStore } from './clients.ts';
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
  readonly sessions: SessionStore;
  readonly grants: GrantStore;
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
    this.sessions = new SessionStore(this.#db);
    this.grants = new GrantStore(this.#db);
    this.tickets = new TicketStore(this.#db);
    this.emailSends = new EmailSendStore(this.#db);
    this.emailTemplates = new EmailTemplateStore(this.#db);
    this.templateSends = new TemplateSendStore(this.#db);
    this.signingKeys = new SigningKeyStore(this.#db);
    this.groups.addStartingGroups();
  }

  close(): void {
    this.#db.close();
  }
}
