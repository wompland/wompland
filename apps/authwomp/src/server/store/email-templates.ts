import type { EmailTemplate, TemplateKey } from '../../core/email-template.ts';
import type { UserId } from '../../core/ids.ts';
import { NotFoundError } from '../errors.ts';
import type { Database } from './database.ts';
import { emailTemplateRowSchema } from './rows.ts';

const SELECT_TEMPLATES = `SELECT email_templates.*, (
    SELECT json_group_array(client_id) FROM email_template_clients WHERE template_key = email_templates.key
  ) AS client_ids FROM email_templates`;

/** The emails admins wrote for apps to send with `POST /email/:key`. */
export class EmailTemplateStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): EmailTemplate[] {
    return this.#db
      .prepare(`${SELECT_TEMPLATES} ORDER BY key`)
      .all()
      .map((row) => emailTemplateRowSchema.parse(row));
  }

  find(key: string): EmailTemplate | undefined {
    const row = this.#db.prepare(`${SELECT_TEMPLATES} WHERE key = ?`).get(key);
    return row === undefined ? undefined : emailTemplateRowSchema.parse(row);
  }

  get(key: string): EmailTemplate {
    const template = this.find(key);
    if (template === undefined) throw new NotFoundError(`No email template with key ${key}`);
    return template;
  }

  create(template: EmailTemplate, createdBy: UserId): void {
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `INSERT INTO email_templates (key, subject, body, to_addresses, to_signed_in_user,
             reply_to_signed_in_user, add_sender_to, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          template.key,
          template.subject,
          template.body,
          JSON.stringify(template.to.addresses),
          template.to.signedInUser ? 1 : 0,
          template.replyToSignedInUser ? 1 : 0,
          template.addSenderTo ?? null,
          createdBy,
          this.#db.timestamp(),
        );
      this.#setClients(template);
    });
  }

  /** Replaces the template saved as `key`, which may be given a new key. */
  update(key: TemplateKey, template: EmailTemplate): void {
    this.get(key);
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `UPDATE email_templates SET key = ?, subject = ?, body = ?, to_addresses = ?,
             to_signed_in_user = ?, reply_to_signed_in_user = ?, add_sender_to = ?
           WHERE key = ?`,
        )
        .run(
          template.key,
          template.subject,
          template.body,
          JSON.stringify(template.to.addresses),
          template.to.signedInUser ? 1 : 0,
          template.replyToSignedInUser ? 1 : 0,
          template.addSenderTo ?? null,
          key,
        );
      this.#setClients(template);
    });
  }

  /** Credits the templates `from` wrote to `to`. */
  reassignCreator(from: UserId, to: UserId): void {
    this.#db
      .prepare('UPDATE email_templates SET created_by = ? WHERE created_by = ?')
      .run(to, from);
  }

  delete(key: TemplateKey): void {
    this.get(key);
    this.#db.prepare('DELETE FROM email_templates WHERE key = ?').run(key);
  }

  #setClients(template: EmailTemplate): void {
    this.#db.prepare('DELETE FROM email_template_clients WHERE template_key = ?').run(template.key);
    const add = this.#db.prepare(
      'INSERT INTO email_template_clients (template_key, client_id) VALUES (?, ?)',
    );
    for (const clientId of new Set(template.allowedClientIds)) add.run(template.key, clientId);
  }
}
