import type { Fetch } from '../providers/provider.ts';
import type { Mailer } from './mailer.ts';
import { MailError, parseAddress } from './mailer.ts';

const SEND_URL = 'https://api.brevo.com/v3/smtp/email';

/** Sends through Brevo's transactional email API. */
export function brevoMailer(apiKey: string, from: string, fetcher: Fetch): Mailer {
  const sender = parseAddress(from);
  return {
    async send(message) {
      const response = await fetcher(SEND_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify({
          sender,
          to: [{ email: message.to }],
          subject: message.subject,
          htmlContent: message.html,
          textContent: message.text,
          ...(message.replyTo === undefined ? {} : { replyTo: { email: message.replyTo } }),
        }),
      });
      if (!response.ok) {
        throw new MailError(`Brevo answered ${response.status}: ${await response.text()}`);
      }
    },
  };
}
