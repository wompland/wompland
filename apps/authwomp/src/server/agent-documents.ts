import type { OutboundFetch } from '@wompland/outbound';
import { log } from '@wompland/telemetry';
import type { AgentDescription } from '../core/agent.ts';
import { isAgent, parseAgentDocument } from '../core/agent.ts';
import { InvalidDocumentError } from '../core/client-document.ts';
import type { ClientId } from '../core/ids.ts';
import { fetchDocument } from './fetch-document.ts';
import type { Store } from './store/store.ts';

/** The documents of agents. AuthWomp reads only those that an admin added. */
export class AgentDocuments {
  readonly #store: Store;
  readonly #fetch: OutboundFetch;

  constructor(store: Store, outbound: OutboundFetch) {
    this.#store = store;
    this.#fetch = outbound;
  }

  /** What the agent says about itself now. Throws an InvalidDocumentError when that cannot be used. */
  async read(id: ClientId): Promise<AgentDescription> {
    return parseAgentDocument(await fetchDocument(this.#fetch, id), id);
  }

  async refreshAll(): Promise<void> {
    const agents = this.#store.clients.list().filter(isAgent);
    await Promise.all(agents.map(({ id }) => this.refresh(id)));
  }

  /**
   * Takes over the redirect URIs in the agent's document. They can only be on the agent's own site
   * or on the person's computer, so no admin has to approve them. The name stays, because people
   * trust it. Returns why the document could not be used, if it could not.
   */
  async refresh(id: ClientId): Promise<string | undefined> {
    try {
      const { redirectUris } = await this.read(id);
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
