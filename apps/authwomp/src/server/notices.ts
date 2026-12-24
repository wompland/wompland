import type { Notice } from '../ui/account.ts';
import { PROFILE_PROBLEMS } from '../core/profile.ts';

/** Messages that a redirect asks /account to show, by name, so a link cannot inject text. */
const NOTICES = {
  linked: { tone: 'success', text: 'Sign-in added. You can now use it to sign in to WompLand.' },
  'identity-removed': { tone: 'success', text: 'Sign-in removed.' },
  renamed: { tone: 'success', text: 'Name saved. Womps see it when you next open them.' },
  'bad-name': { tone: 'warning', text: `${PROFILE_PROBLEMS['bad-name']} Your name is unchanged.` },
  'username-saved': {
    tone: 'success',
    text: 'Username saved. Womps see it when you next open them.',
  },
  'primary-email-saved': {
    tone: 'success',
    text: 'Primary email saved. Womps see it when you next open them.',
  },
  'passkey-added': { tone: 'success', text: 'Passkey added. You can now sign in with it.' },
  'passkey-removed': { tone: 'success', text: 'Passkey removed.' },
  'email-sent': {
    tone: 'success',
    text: 'We sent a link to that address. Open it in this browser to add it.',
  },
  'email-failed': {
    tone: 'warning',
    text: 'We could not send the email. Please try again in a moment.',
  },
  disconnected: {
    tone: 'success',
    text: 'App disconnected. What it already started may finish within 5 minutes.',
  },
  'agent-disconnected': {
    tone: 'success',
    text: 'Agent disconnected. It may still work for up to 15 minutes.',
  },
  'last-sign-in': {
    tone: 'warning',
    text: 'That is your only way to sign in, so it stays. Add another one first.',
  },
} satisfies Record<string, Notice>;

export type NoticeName = keyof typeof NOTICES;

/** The account page, showing this notice. */
export function accountWith(notice: NoticeName): string {
  return `/account?notice=${notice}`;
}

export function findNotice(name: string | undefined): Notice | undefined {
  return name !== undefined && Object.hasOwn(NOTICES, name)
    ? NOTICES[name as NoticeName]
    : undefined;
}
