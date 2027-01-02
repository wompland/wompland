# @wompland/settings

Reads the settings that every womp has from the environment. A wrong one stops the womp with an
error that names it.

```ts
import { originIn, portIn, signInUnlessOpen } from '@wompland/settings';

const config = {
  port: portIn(env, 8796),
  publicOrigin: originIn(env, 'APP_URL'),
  signIn: signInUnlessOpen(env, {
    variable: 'PINWOMP_OPEN',
    lets: 'use the pins',
  }),
};
```

- `portIn` reads `PORT`, or gives the womp's own port when it is not set.
- `originIn` reads the address of a womp, and gives its origin. It gives undefined when the
  variable is not set.
- `signInUnlessOpen` reads the sign-in settings. Without them a womp starts only when its own
  variable says that anyone may use it, so a lost `.env` file does not open it.

A setting that only one womp has belongs in that womp's `config.ts`.
