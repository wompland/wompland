import type { Transporter } from 'nodemailer';
import { createTransport } from 'nodemailer';
import type { Mailer } from './mailer.ts';
import { MailError } from './mailer.ts';

/** Sends through an SMTP server, such as `smtps://user:pass@host:465`. */
export function smtpMailer(url: string, from: string): Mailer {
  return transportMailer(createTransport(url), from);
}

/** Sends through any nodemailer transport; tests pass one that delivers nowhere. */
export function transportMailer(transport: Pick<Transporter, 'sendMail'>, from: string): Mailer {
  return {
    async send(message) {
      try {
        await transport.sendMail({ from, ...message });
      } catch (error) {
        throw new MailError(`SMTP delivery to ${message.to} failed`, { cause: error });
      }
    },
  };
}
