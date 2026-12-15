import { finishSignIn, isSignInCallback, isSignInCancelled, startSignIn } from './auth.js';
import { SendError, sendTemplateEmail } from './email.js';
import { betaStageOf, rememberBetaHint } from './hint.js';
import { checkSignIn, handCallbackToParent, isSilentCallbackFrame } from './silent.js';

/**
 * @typedef {{ token: string, name: string, email: string }} Session
 * @typedef {{ why: string }} Application
 * @typedef {{ kind: 'checking' }
 *   | { kind: 'signedOut' }
 *   | { kind: 'signingIn' }
 *   | { kind: 'needsEmail', name: string }
 *   | { kind: 'admitted', name: string }
 *   | { kind: 'applied', email: string }
 *   | { kind: 'ready', session: Session, draft: Application }
 *   | { kind: 'sending', session: Session, draft: Application }
 *   | { kind: 'sent' }
 *   | { kind: 'failed', message: string, retry: BetaState }} BetaState
 */

const EMPTY_DRAFT = { why: '' };

/** Which panel each state shows. Sending keeps the form on screen, locked. */
const PANEL_OF = {
  checking: 'checking',
  signedOut: 'signedOut',
  signingIn: 'signingIn',
  needsEmail: 'needsEmail',
  admitted: 'admitted',
  applied: 'applied',
  ready: 'form',
  sending: 'form',
  sent: 'sent',
  failed: 'failed',
};

/** How far reaching each state shows this person has come; null means not yet. Others tell us nothing. */
const BETA_HINT = { ready: null, applied: 'applied', sent: 'applied', admitted: 'admitted' };

const SIGN_IN_FAILED = 'We couldn’t sign you in. Please try again.';
const SIGN_IN_CANCELLED = 'Sign-in was cancelled. You can try again whenever you like.';
const UNREACHABLE = 'We couldn’t reach WompLand. Check your connection and try again.';

/** What to tell the person for each refusal from POST /email/:key. */
const SEND_FAILURES = {
  400: 'Your application didn’t match what we expected, so it wasn’t sent. Please try again later.',
  401: 'Your sign-in has expired. Sign in again to send your application.',
  403: 'Applications aren’t open right now. Please try again later.',
  404: 'Applications aren’t open right now. Please try again later.',
  429: 'You’ve applied very recently. Please wait a few minutes before you try again.',
};
const SEND_FAILED =
  'We couldn’t send your application just now. Please try again in a few minutes.';

const page = {
  panels: document.querySelectorAll('[data-panel]'),
  name: document.querySelectorAll('[data-name]'),
  email: document.querySelector('[data-email]'),
  appliedEmail: document.querySelector('[data-applied-email]'),
  form: document.querySelector('#application'),
  controls: document.querySelector('#application fieldset'),
  why: document.querySelector('#why'),
  submit: document.querySelector('#application button[type="submit"]'),
  failure: document.querySelector('[data-failure]'),
};

/**
 * The page's HTML starts on the checking panel.
 * @type {BetaState}
 */
let state = { kind: 'checking' };

/** @param {BetaState} next */
function transition(next) {
  const panelChanged = PANEL_OF[next.kind] !== PANEL_OF[state.kind];
  state = next;
  const hint = BETA_HINT[state.kind];
  if (hint !== undefined) rememberBetaHint(hint);
  render(state);
  if (panelChanged) focusPanel(PANEL_OF[state.kind]);
}

/** @param {BetaState} current */
function render(current) {
  const shown = PANEL_OF[current.kind];
  for (const panel of page.panels) panel.hidden = panel.dataset.panel !== shown;

  if (current.kind === 'needsEmail' || current.kind === 'admitted') fillName(current.name);
  if (current.kind === 'applied') page.appliedEmail.textContent = current.email;
  if (current.kind === 'ready' || current.kind === 'sending') renderForm(current);
  if (current.kind === 'failed') page.failure.textContent = current.message;
}

/** @param {Extract<BetaState, { kind: 'ready' | 'sending' }>} current */
function renderForm(current) {
  const sending = current.kind === 'sending';
  fillName(current.session.name);
  page.email.textContent = current.session.email;
  page.controls.disabled = sending;
  page.form.setAttribute('aria-busy', String(sending));
  page.submit.textContent = sending ? 'Sending…' : 'Send application';
  page.why.value = current.draft.why;
}

/** @param {string} name */
function fillName(name) {
  for (const slot of page.name) slot.textContent = name || 'there';
}

/** @param {string} panel */
function focusPanel(panel) {
  document.querySelector(`[data-panel="${panel}"] h2`)?.focus();
}

async function signIn() {
  try {
    await startSignIn();
  } catch {
    transition({ kind: 'failed', message: UNREACHABLE, retry: { kind: 'signedOut' } });
  }
}

/** @param {URL} callbackUrl */
async function completeSignIn(callbackUrl) {
  transition({ kind: 'signingIn' });
  try {
    const user = await finishSignIn(callbackUrl);
    transition(stateForUser(user));
  } catch (error) {
    const message = isSignInCancelled(error) ? SIGN_IN_CANCELLED : SIGN_IN_FAILED;
    transition({ kind: 'failed', message, retry: { kind: 'signedOut' } });
  } finally {
    history.replaceState(null, '', location.pathname);
  }
}

/** Someone already signed in to AuthWomp skips the sign-in step. */
async function checkSignedIn() {
  const check = await checkSignIn();
  transition(check.kind === 'signedIn' ? stateForUser(check.user) : { kind: 'signedOut' });
}

/**
 * Someone let in is told so even without an email, and an applicant is never asked twice.
 * @param {import('./auth.js').SignedInUser} user
 * @returns {BetaState}
 */
function stateForUser({ token, name, email, groups }) {
  const stage = betaStageOf(groups);
  if (stage === 'admitted') return { kind: 'admitted', name };
  if (!email) return { kind: 'needsEmail', name };
  if (stage === 'applied') return { kind: 'applied', email };
  return { kind: 'ready', session: { token, name, email }, draft: EMPTY_DRAFT };
}

/** @param {SubmitEvent} event */
async function apply(event) {
  event.preventDefault();
  if (state.kind !== 'ready') return;

  const { session } = state;
  const draft = readDraft();
  transition({ kind: 'sending', session, draft });
  try {
    await sendApplication(session.token, draft);
    transition({ kind: 'sent' });
  } catch (error) {
    transition(stateForSendFailure(error, session, draft));
  }
}

/**
 * The confirmation is a courtesy: once the application reaches us, it counts as sent.
 * @param {string} token
 * @param {Application} draft
 */
async function sendApplication(token, draft) {
  await sendTemplateEmail('beta-application', token, draft);
  await sendTemplateEmail('beta-confirmation', token, draft).catch(() => {});
}

/**
 * @param {unknown} error
 * @param {Session} session
 * @param {Application} draft
 * @returns {BetaState}
 */
function stateForSendFailure(error, session, draft) {
  if (!(error instanceof SendError)) {
    return { kind: 'failed', message: UNREACHABLE, retry: { kind: 'ready', session, draft } };
  }
  if (error.status === 422) return { kind: 'needsEmail', name: session.name };
  const retry = error.status === 401 ? { kind: 'signedOut' } : { kind: 'ready', session, draft };
  return { kind: 'failed', message: sendFailureMessage(error), retry };
}

/** @param {SendError} error */
function sendFailureMessage({ status, retryAfterSeconds }) {
  if (status === 429 && retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return `You’ve applied very recently. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  return SEND_FAILURES[status] ?? SEND_FAILED;
}

/** @returns {Application} */
function readDraft() {
  return { why: page.why.value.trim() };
}

for (const button of document.querySelectorAll('[data-action="sign-in"]')) {
  button.addEventListener('click', () => void signIn());
}
document.querySelector('[data-action="retry"]').addEventListener('click', () => {
  if (state.kind === 'failed') transition(state.retry);
});
page.form.addEventListener('submit', (event) => void apply(event));

const here = new URL(location.href);
if (isSilentCallbackFrame()) handCallbackToParent();
else if (isSignInCallback(here)) void completeSignIn(here);
else void checkSignedIn();
