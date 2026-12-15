export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where replies go, when not to the sender. */
  replyTo?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** The mailer could not hand the message over for delivery. */
export class MailError extends Error {}

export interface Address {
  name?: string;
  email: string;
}

/** Reads `Name <email@host>` or a bare address, as AUTHWOMP_MAIL_FROM allows. */
export function parseAddress(text: string): Address {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(text);
  if (match?.[2] === undefined) return { email: text.trim() };
  const name = match[1]?.replace(/^"|"$/g, '');
  return name ? { name, email: match[2] } : { email: match[2] };
}
