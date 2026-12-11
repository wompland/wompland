import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';

/**
 * Passkeys are the one part of AuthWomp that needs JavaScript. The server
 * renders their controls hidden; this script shows them where WebAuthn works.
 */

interface Ceremony<Options> {
  ticket: string;
  options: Options;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Please try again.');
  return data;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.name === 'NotAllowedError') {
    return 'The passkey request was cancelled.';
  }
  return error instanceof Error ? error.message : String(error);
}

/** Runs `action` when the section's button is pressed, showing any failure in the section. */
function wire(section: HTMLElement, action: () => Promise<void>): void {
  const button = section.querySelector('button');
  const error = section.querySelector<HTMLElement>('[data-passkey-error]');
  if (button === null) return;
  section.hidden = false;
  button.addEventListener('click', () => {
    button.disabled = true;
    if (error !== null) error.textContent = '';
    action()
      .catch((failure: unknown) => {
        if (error !== null) error.textContent = messageOf(failure);
      })
      .finally(() => {
        button.disabled = false;
      });
  });
}

async function signIn(returnTo: string): Promise<void> {
  WebAuthnAbortService.cancelCeremony();
  const { ticket, options } = await postJson<Ceremony<PublicKeyCredentialRequestOptionsJSON>>(
    '/login/passkey/options',
    {},
  );
  const response = await startAuthentication({ optionsJSON: options });
  const { redirect } = await postJson<{ redirect: string }>('/login/passkey/verify', {
    ticket,
    response,
    returnTo,
  });
  window.location.assign(redirect);
}

async function register(name: string): Promise<void> {
  const { ticket, options } = await postJson<Ceremony<PublicKeyCredentialCreationOptionsJSON>>(
    '/account/passkeys/options',
    {},
  );
  const response = await startRegistration({ optionsJSON: options });
  const { redirect } = await postJson<{ redirect: string }>('/account/passkeys/verify', {
    ticket,
    response,
    name,
  });
  window.location.assign(redirect);
}

if (browserSupportsWebAuthn()) {
  const signInSection = document.querySelector<HTMLElement>('[data-passkey-signin]');
  if (signInSection !== null) {
    const returnTo = signInSection.querySelector('button')?.dataset['returnTo'] ?? '/account';
    wire(signInSection, () => signIn(returnTo));
  }
  const registerSection = document.querySelector<HTMLElement>('[data-passkey-register]');
  if (registerSection !== null) {
    const nameInput = registerSection.querySelector<HTMLInputElement>('input[name="passkey_name"]');
    wire(registerSection, () => register(nameInput?.value ?? ''));
  }
}
