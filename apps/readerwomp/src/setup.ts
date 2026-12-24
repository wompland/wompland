import type { PersonScope } from '@wompland/domain';
import type { Grant } from '@wompland/oidc-client';

import { LIST_SCOPES, missingFrom } from './permissions.ts';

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
  /** The river that reads that list. */
  river?: LinkedRiver;
}

/** A person's river at RiverWomp that reads their list. */
export interface LinkedRiver {
  id: string;
  /** Whether ReaderWomp made it and may remove it. The person can have had one before. */
  isOurs: boolean;
}

/** Whether the connection can do everything that ReaderWomp asks for. */
export function isComplete(connection: Connection | undefined): connection is Connection {
  return connection !== undefined && missingFrom(connection.scopes).length === 0;
}

/**
 * Setup's steps, in order. One is done when its fact is there, so a step can always be run again.
 * ReaderWomp tries the first one by itself, so people see it only when it takes something from them.
 */
const STEPS = [
  {
    name: 'connect',
    isDone: ({ connection }: Setup) =>
      LIST_SCOPES.every((scope) => connection?.scopes.includes(scope)),
  },
  { name: 'choose-list', isDone: ({ listId }: Setup) => listId !== undefined },
  { name: 'follow-list', isDone: ({ river }: Setup) => river !== undefined },
] as const;

export type SetupStep = (typeof STEPS)[number]['name'];

/** Where setup goes on, or undefined when it is finished. */
export function nextStep(setup: Setup): SetupStep | undefined {
  return STEPS.find(({ isDone }) => !isDone(setup))?.name;
}
