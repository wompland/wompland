import { html } from 'hono/html';
import type { MailMessage } from '../server/mail/mailer.ts';

/** The email that carries a sign-in link. `purpose` says what following the link does. */
export async function signInLinkEmail(
  to: string,
  link: string,
  purpose: 'sign-in' | 'link',
): Promise<MailMessage> {
  const action =
    purpose === 'sign-in'
      ? 'sign in to WompLand'
      : 'add this email address to your WompLand account';
  const body = await html`<p>Follow this link to ${action}:</p>
    <p><a href="${link}">${link}</a></p>
    <p>
      The link works once and expires in 15 minutes. If you did not ask for it, ignore this email.
    </p>`;
  return {
    to,
    subject: purpose === 'sign-in' ? 'Your WompLand sign-in link' : 'Confirm your email address',
    text: `Follow this link to ${action}:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you did not ask for it, ignore this email.\n`,
    html: body.toString(),
  };
}
