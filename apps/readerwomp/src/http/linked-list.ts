import type { OpmlLists } from '../opml-lists.ts';
import type { Setup } from '../setup.ts';
import type { ListState } from '../ui/settings.ts';
import { listsProblemOf } from './lists-problem-of.ts';

/** The list that the person linked, or why it could not be read. */
export async function linkedList(
  opmlLists: OpmlLists,
  { connection, listId }: Setup,
): Promise<ListState | undefined> {
  if (listId === undefined) return undefined;
  if (connection === undefined) return { problem: 'disconnected' };
  try {
    return await opmlLists.get(connection, listId);
  } catch (error) {
    return { problem: listsProblemOf(error) };
  }
}

/** Whether the list could not be read because the connection has ended. */
export function isDisconnected(list: ListState | undefined): boolean {
  return list !== undefined && 'problem' in list && list.problem === 'disconnected';
}
