import type { PersonScope } from '@wompland/domain';
import type { Grant } from '@wompland/oidc-client';

import { LIST_SCOPES } from './permissions.ts';

/** What lets ReaderWomp act for a person at OpmlWomp and RiverWomp until they end it. */
export interface Connection extends Grant {
  scopes: PersonScope[];
  connectedAt: Date;
}

/** What setup has done for a person so far. Each step adds one fact, which stays when a later step fails. */
export interface Setup {
  connection?: Connection;
  /** OpmlWomp's id of the list they read. */
  listId?: string;
  /** RiverWomp's id of the river that reads that list. */
  riverId?: string;
}

/** Setup's steps, in order. One is done when its fact is there, so a step can always be run again. */
const STEPS = [
  {
    name: 'connect',
    isDone: ({ connection }: Setup) =>
      LIST_SCOPES.every((scope) => connection?.scopes.includes(scope)),
  },
  { name: 'choose-list', isDone: ({ listId }: Setup) => listId !== undefined },
] as const;

export type SetupStep = (typeof STEPS)[number]['name'];

/** Where setup goes on, or undefined when it is finished. */
export function nextStep(setup: Setup): SetupStep | undefined {
  return STEPS.find(({ isDone }) => !isDone(setup))?.name;
}
