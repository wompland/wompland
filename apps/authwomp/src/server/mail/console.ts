import type { Mailer } from './mailer.ts';

/** Logs each message instead of sending it, for development. */
export function consoleMailer(log: (text: string) => void = console.log): Mailer {
  return {
    send(message) {
      const replyTo = message.replyTo === undefined ? '' : ` (reply to ${message.replyTo})`;
      log(`Mail to ${message.to}${replyTo}: ${message.subject}\n${message.text}`);
      return Promise.resolve();
    },
  };
}
