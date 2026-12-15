import type { Context } from 'hono';
import { Hono } from 'hono';
import type { EmailLinkState, WelcomePageProps } from '../ui/welcome.ts';
import { welcomePage } from '../ui/welcome.ts';
import { continuationOf, welcomeUrl } from './account-steps.ts';
import type { AppDeps } from './app.ts';
import { sendEmailLink } from './email-login.ts';
import { parseEmail, stringField } from './form.ts';
import { checkName, PROFILE_PROBLEMS } from '../core/profile.ts';
import { missingSteps, saveUsername, suggestedUsername, usernameCheck } from './profile.ts';
import type { CurrentSession } from './session.ts';

type WelcomeEnv = { Variables: { session: CurrentSession } };

/** /account/welcome: asks for a username and a verified email, then continues to where the person was going. */
export function welcomeRoutes(deps: AppDeps): Hono<WelcomeEnv> {
  const routes = new Hono<WelcomeEnv>();

  routes.get('/', (c) => {
    const { user } = c.var.session;
    const continuation = continuationOf(c.req.query('return_to'));
    const steps = missingSteps(deps, user);
    if (steps.length === 0) return c.redirect(continuation);
    return c.html(
      welcomePage({
        user,
        steps,
        continuation,
        values: { name: user.name, username: suggestedUsername(deps.store, user) ?? '', email: '' },
        emailLink: emailLinkStateOf(c.req.query('email_link')),
      }),
    );
  });

  routes.post('/', async (c) => {
    const { user } = c.var.session;
    const form = await c.req.parseBody();
    const continuation = continuationOf(stringField(form, 'return_to'));
    const values = {
      name: stringField(form, 'name') ?? '',
      username: stringField(form, 'username') ?? '',
      email: '',
    };
    // The name is checked first and saved last, so a wrong username saves nothing.
    const name = checkName(values.name);
    const username = name.ok
      ? saveUsername(deps.store, user, values.username)
      : usernameCheck(deps.store, user, values.username);
    if (!name.ok || !username.ok) {
      return showAgain(c, deps, {
        continuation,
        values,
        errors: {
          name: name.ok ? undefined : PROFILE_PROBLEMS[name.problem],
          username: username.ok ? undefined : PROFILE_PROBLEMS[username.problem],
        },
      });
    }
    deps.store.accounts.rename(user.id, name.value);
    return c.redirect(welcomeUrl(continuation));
  });

  routes.post('/email', async (c) => {
    const { user } = c.var.session;
    if (deps.mailer === undefined) return c.notFound();
    const form = await c.req.parseBody();
    const continuation = continuationOf(stringField(form, 'return_to'));
    const raw = stringField(form, 'email') ?? '';
    const email = parseEmail(raw);
    if (email === undefined) {
      return showAgain(c, deps, {
        continuation,
        values: {
          name: user.name,
          username: suggestedUsername(deps.store, user) ?? '',
          email: raw,
        },
        errors: { email: 'Enter a valid email address.' },
      });
    }
    const result = await sendEmailLink(c, deps, {
      email,
      returnTo: welcomeUrl(continuation),
      linkingUserId: user.id,
      makesPrimaryEmail: true,
    });
    return c.redirect(welcomeUrl(continuation, result === 'failed' ? 'failed' : 'sent'));
  });

  return routes;
}

function showAgain(
  c: Context<WelcomeEnv>,
  deps: AppDeps,
  props: Pick<WelcomePageProps, 'continuation' | 'values' | 'errors'>,
): Response | Promise<Response> {
  const { user } = c.var.session;
  return c.html(welcomePage({ ...props, user, steps: missingSteps(deps, user) }), 400);
}

function emailLinkStateOf(value: string | undefined): EmailLinkState | undefined {
  return value === 'sent' || value === 'failed' ? value : undefined;
}
