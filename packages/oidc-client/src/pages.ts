import { html } from 'hono/html';

type Html = ReturnType<typeof html>;

function page(props: { title: string; message: string; action: Html }) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${props.title}</title>
        <style>
          body {
            font:
              1rem/1.5 system-ui,
              sans-serif;
            max-width: 36rem;
            margin: 4rem auto;
            padding: 0 1rem;
          }
        </style>
      </head>
      <body>
        <h1>${props.title}</h1>
        <p>${props.message}</p>
        <p>${props.action}</p>
      </body>
    </html>`;
}

export function signedOutPage() {
  return page({
    title: 'Signed out',
    message: 'You have signed out.',
    action: signInAgainLink(),
  });
}

export function signInExpiredPage() {
  return page({
    title: 'Sign-in expired',
    message: 'This sign-in was started too long ago or in another browser.',
    action: signInAgainLink(),
  });
}

export function signInFailedPage(message: string) {
  return page({ title: 'Sign-in failed', message, action: signInAgainLink() });
}

export function noAccessPage() {
  return page({
    title: 'No access',
    message: 'Your WompLand account does not have access to this app.',
    action: signOutForm(),
  });
}

function signInAgainLink() {
  return html`<a href="/auth/login">Sign in again</a>`;
}

function signOutForm() {
  return html`<form method="post" action="/auth/logout">
    <button type="submit">Sign out and use another account</button>
  </form>`;
}
