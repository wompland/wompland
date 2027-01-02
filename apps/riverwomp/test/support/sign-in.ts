import type { createApp } from '../../src/http/app.ts';

const ORIGIN = 'http://localhost';

/** Requests from one signed-in person's browser. */
export function browserOf(app: ReturnType<typeof createApp>['app'], person: string) {
  const headers = { 'x-person': person };
  return {
    get: (path: string) => app.request(path, { headers }),
    post: (path: string, form: Record<string, string> = {}, origin = ORIGIN) =>
      app.request(path, {
        method: 'POST',
        headers: { ...headers, origin },
        body: new URLSearchParams(form),
      }),
  };
}
