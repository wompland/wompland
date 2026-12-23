import type { PersonScope } from '@wompland/domain';

import { Store } from '../src/db/store.ts';
import { OpmlLists } from '../src/opml-lists.ts';
import { CONNECTION_SCOPES } from '../src/permissions.ts';
import { personId } from '../src/person.ts';
import { Rivers } from '../src/rivers.ts';
import { Syncs } from '../src/syncs.ts';
import type { SignIn } from '../src/http/app.ts';
import { FakeRiverWomp } from './fake-river-womp.ts';
import { APP_URL, labApp, RIVERWOMP_URL } from './lab-app.ts';
import { FakeOpmlWomp } from './support.ts';

const clock = () => new Date();

interface Answer {
  status: number;
  location: string | null;
  body: string;
}

/** ReaderWomp's pages with an OpmlWomp and a RiverWomp of their own. RiverWomp has no river yet. */
export class AppLab {
  readonly store = new Store(':memory:');
  readonly opmlWomp = new FakeOpmlWomp();
  readonly riverWomp = new FakeRiverWomp(clock);
  readonly app: ReturnType<typeof labApp>;

  constructor(signIn?: SignIn) {
    const { store, opmlWomp, riverWomp } = this;
    riverWomp.rivers = [];
    riverWomp.canRead = (listUrl) => opmlWomp.isReadableFor(RIVERWOMP_URL, listUrl);
    const opmlLists = new OpmlLists(opmlWomp);
    const syncs = new Syncs({ store, opmlLists, rivers: new Rivers(riverWomp), clock });
    this.app = labApp({ store, opmlWomp, riverWomp, syncs, clock, ...(signIn && { signIn }) });
  }

  connect(person: string, scopes: PersonScope[] = CONNECTION_SCOPES): void {
    this.store.setups.keepConnection(personId(person), {
      refreshToken: `connection of ${person}`,
      scopes,
      connectedAt: new Date('2026-12-01T12:00:00Z'),
    });
  }

  async open(path: string, person = 'ada'): Promise<Answer> {
    return answerOf(await this.app.request(path, { headers: { 'x-person': person } }));
  }

  async submit(
    path: string,
    fields: Record<string, string> = {},
    { person = 'ada', origin = APP_URL } = {},
  ): Promise<Answer> {
    const response = await this.app.request(path, {
      method: 'POST',
      headers: { 'x-person': person, origin },
      body: new URLSearchParams(fields),
    });
    return answerOf(response);
  }
}

async function answerOf(response: Response): Promise<Answer> {
  const { status, headers } = response;
  return { status, location: headers.get('location'), body: await response.text() };
}
