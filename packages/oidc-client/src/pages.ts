import { html } from 'hono/html';

type Html = ReturnType<typeof html>;

export function problemPage(props: { title: string; message: string; action?: Html }) {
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
        ${props.action === undefined ? '' : html`<p>${props.action}</p>`}
      </body>
    </html>`;
}

export function signInAgainLink() {
  return html`<a href="/auth/login">Sign in again</a>`;
}

export function signOutForm() {
  return html`<form method="post" action="/auth/logout">
    <button type="submit">Sign out and use another account</button>
  </form>`;
}
