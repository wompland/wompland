import { html } from 'hono/html';
import type { User } from '../core/account.ts';
import { layout } from './layout.ts';

export interface EndSessionRequest {
  clientId?: string | undefined;
  postLogoutRedirectUri?: string | undefined;
  state?: string | undefined;
}

/** Asks before signing out when the app could not show it was the one asking. */
export function confirmSignOutPage(props: { user: User; request: EndSessionRequest }) {
  const { request } = props;
  return layout(
    { title: 'Sign out', user: props.user },
    html`<section class="card bg-base-100 border-base-300 border-2">
      <div class="card-body gap-4">
        <h1 class="text-h2 font-bold">Sign out of WompLand?</h1>
        <p>You will be signed out of every app that uses your WompLand account on this browser.</p>
        <form class="card-actions" method="post" action="/end-session">
          ${hidden('client_id', request.clientId)}
          ${hidden('post_logout_redirect_uri', request.postLogoutRedirectUri)}
          ${hidden('state', request.state)}
          <button class="btn btn-primary" type="submit">Sign out</button>
          <a class="btn btn-ghost" href="/account">Stay signed in</a>
        </form>
      </div>
    </section>`,
  );
}

function hidden(name: string, value: string | undefined) {
  return value === undefined ? '' : html`<input type="hidden" name="${name}" value="${value}" />`;
}
