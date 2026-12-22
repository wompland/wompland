import type { OutboundFetch } from '@wompland/outbound';
import { describeNetworkError, readLimited, ResponseTooLarge } from '@wompland/outbound';
import type { Review } from '../core/client-changes.ts';
import { installedApis, reviewOf } from '../core/client-changes.ts';
import type { AppRequest, DocumentSource, StoredDocument } from '../core/client-document.ts';
import {
  conflictOf,
  DOCUMENT_PATH,
  InvalidDocumentError,
  parseClientDocument,
} from '../core/client-document.ts';
import type { Client } from '../core/client.ts';
import type { Store } from './store/store.ts';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 16 * 1024;

/** The documents of the apps that have an address: reads them, and compares them with what is approved. */
export class ClientDocuments {
  readonly #store: Store;
  readonly #fetch: OutboundFetch;

  constructor(store: Store, outbound: OutboundFetch) {
    this.#store = store;
    this.#fetch = outbound;
  }

  /** Reads the document at the app's address. One that cannot be used changes nothing but `failure`. */
  async read(stored: StoredDocument): Promise<void> {
    try {
      const text = await this.#fetchFrom(stored.address);
      this.#parse(stored, text);
      this.#store.clientDocuments.recordRead(stored, text);
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      this.#store.clientDocuments.recordFailure(stored, error.message);
    }
  }

  /** What the app asks for that is not approved. Undefined while no document of it can be used. */
  review(client: Client): Review | undefined {
    const stored = this.#store.clientDocuments.find(client.id);
    if (stored === undefined) return undefined;
    const request = this.#lastGood(stored);
    if (request === undefined) return undefined;
    const installed = installedApis(this.#store.clients.list());
    return reviewOf({ client, request, origin: stored.address, installed });
  }

  /** The last document, unless another app took its name or API since, or this version refuses it. */
  #lastGood(stored: StoredDocument): AppRequest | undefined {
    if (stored.text === undefined) return undefined;
    try {
      return this.#parse(stored, stored.text);
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      return undefined;
    }
  }

  #parse({ clientId, address }: StoredDocument, text: string): AppRequest {
    const source: DocumentSource = { clientId, origin: address };
    const request = parseClientDocument(text, source);
    const conflict = conflictOf(request, source, this.#store.clients.list());
    if (conflict !== undefined) throw new InvalidDocumentError(conflict);
    return request;
  }

  /** Throws an InvalidDocumentError when there is nothing to read, whatever the reason. */
  async #fetchFrom(address: string): Promise<string> {
    let response: Response;
    let body: Buffer;
    try {
      response = await this.#fetch(address + DOCUMENT_PATH, {
        headers: { accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = await readLimited(response, MAX_BYTES);
    } catch (error) {
      throw new InvalidDocumentError(reasonFor(error));
    }
    if (response.status !== 200) {
      throw new InvalidDocumentError(`${DOCUMENT_PATH} answered ${response.status}.`);
    }
    return body.toString('utf8');
  }
}

function reasonFor(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `It did not answer within ${TIMEOUT_MS / 1000} seconds.`;
  }
  if (error instanceof ResponseTooLarge) return `It is larger than ${MAX_BYTES / 1024} KB.`;
  return `It could not be reached: ${describeNetworkError(error)}.`;
}
