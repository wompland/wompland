import type { OutboundFetch } from '@wompland/outbound';
import { log } from '@wompland/telemetry';
import type { AgentDescription } from '../core/agent.ts';
import { isAgent, parseAgentDocument } from '../core/agent.ts';
import { InvalidDocumentError, isSameName } from '../core/client-document.ts';
import type { Client } from '../core/client.ts';
import type { ClientId, UserId } from '../core/ids.ts';
import { fetchDocument } from './fetch-document.ts';
import type { Store } from './store/store.ts';

/** The documents of agents: those that people connected, and those that ask someone now. */
export class AgentDocuments {
  readonly #store: Store;
  readonly #fetch: OutboundFetch;
  readonly #now: () => number;

  constructor(store: Store, outbound: OutboundFetch, now: () => number) {
    this.#store = store;
    this.#fetch = outbound;
    this.#now = now;
  }

  /**
   * An agent that nobody connected yet, as its document describes it. It is not stored, because
   * the person may still refuse it. Throws an InvalidDocumentError when it cannot be used.
   */
  async introduce(id: ClientId, asked: UserId): Promise<Client> {
    const { name, redirectUris } = await this.#read(id);
    const app = this.#store.clients.listApps().find((other) => isSameName(other.name, name));
    if (app !== undefined) throw new InvalidDocumentError(`An app here is named ${app.name}.`);
    return {
      id,
      name,
      redirectUris,
      authentication: { kind: 'public' },
      access: { kind: 'everyone' },
      mayAskFor: [],
      mayConnect: false,
      isPartOfWompLand: false,
      createdBy: asked,
      createdAt: new Date(this.#now()).toISOString(),
    };
  }

  /** What the agent says about itself now. Throws an InvalidDocumentError when that cannot be used. */
  async #read(id: ClientId): Promise<AgentDescription> {
    return parseAgentDocument(await fetchDocument(this.#fetch, id), id);
  }

  /** One at a time, because people can connect any number of agents. */
  async refreshAll(): Promise<void> {
    for (const { id } of this.#store.clients.list().filter(isAgent)) await this.refresh(id);
  }

  /**
   * Takes over the redirect URIs in the agent's document. They can only be on the agent's own site
   * or on the person's computer, so no admin has to approve them. The name stays, because people
   * trust it. Returns why the document could not be used, if it could not.
   */
  async refresh(id: ClientId): Promise<string | undefined> {
    try {
      const { redirectUris } = await this.#read(id);
      const agent = this.#store.clients.find(id);
      if (agent === undefined) return undefined;
      if (redirectUris.join(' ') !== agent.redirectUris.join(' ')) {
        this.#store.clients.update(id, { ...agent, redirectUris });
        log.info(`${agent.name} now has the redirect URIs ${redirectUris.join(' ')}`);
      }
      return undefined;
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      log.warn(`The document of the agent ${id} cannot be used: ${error.message}`);
      return error.message;
    }
  }
}
