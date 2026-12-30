import type { Following } from '../following.ts';
import type { Html } from '../ui/layout.ts';
import { riverLeftNotice } from '../ui/notices.ts';
import { personOf, type PersonContext } from './person-context.ts';

export async function unlinkList(
  c: PersonContext,
  following: Pick<Following, 'end'>,
  returnTo: '/setup' | '/settings',
): Promise<Response> {
  const outcome = await following.end(personOf(c));
  return c.redirect(outcome === 'river-left' ? `${returnTo}?unlinked=river-left` : returnTo, 303);
}

/** Says after `unlinkList` that a river of the person's own still reads the list. */
export function unlinkNotice(c: PersonContext, riverWompUrl: string): Html | undefined {
  return c.req.query('unlinked') === 'river-left' ? riverLeftNotice(riverWompUrl) : undefined;
}
