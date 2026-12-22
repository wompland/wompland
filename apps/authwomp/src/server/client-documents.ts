import type { OutboundFetch } from '@wompland/outbound';
import { describeNetworkError, readLimited, ResponseTooLarge } from '@wompland/outbound';
import { log } from '@wompland/telemetry';
import type { Change, DocumentState, Review } from '../core/client-changes.ts';
import {
  appliesByItself,
  approve,
  installedApis,
  needsAdmin,
  reviewOf,
} from '../core/client-changes.ts';
import type { AppRequest, DocumentSource, StoredDocument } from '../core/client-document.ts';
import {
  conflictOf,
  differencesBetween,
  DOCUMENT_PATH,
  InvalidDocumentError,
  parseClientDocument,
} from '../core/client-document.ts';
import type { Client } from '../core/client.ts';
import type { ClientId } from '../core/ids.ts';
import type { Store } from './store/store.ts';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 16 * 1024;

/** The documents of the apps that have an address: reads them, and compares them with what is approved. */
export class ClientDocuments {
  readonly #store: Store;
  readonly #fetch: OutboundFetch;
  readonly #now: () => number;

  constructor(store: Store, outbound: OutboundFetch, now: () => number) {
    this.#store = store;
    this.#fetch = outbound;
    this.#now = now;
  }

  /** Reads the document of every app that has an address, and logs which ones need an admin. */
  async readAll(): Promise<void> {
    await Promise.all(this.#store.clientDocuments.list().map((stored) => this.read(stored)));
    for (const { client, review, failure } of this.states()) {
      if (failure !== undefined) {
        const { since, reason } = failure;
        log.warn(`The document of ${client.name} cannot be used since ${since}: ${reason}`);
      }
      if (review !== undefined && needsAdmin(review)) {
        log.info(`${client.name} has something to review in /admin`);
      }
    }
  }

  /** How each app with an address stands. */
  states(): DocumentState[] {
    return this.#store.clientDocuments.list().map(({ clientId, failure }) => {
      const client = this.#store.clients.get(clientId);
      return { client, review: this.review(client), failure };
    });
  }

  /**
   * Reads the document at the app's address. One that cannot be used changes nothing but `failure`.
   * A new home page or logo on the app's own site is applied; everything else waits for an admin.
   */
  async read(stored: StoredDocument): Promise<void> {
    const askedAt = new Date(this.#now()).toISOString();
    try {
      const text = await this.#fetchFrom(stored.address);
      const request = this.#parse(stored, text);
      if (!this.#store.clientDocuments.recordRead(stored, text, askedAt)) return;
      logDifferences(stored, request);
      this.#applyOwnAddresses(stored);
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      this.#store.clientDocuments.recordFailure(stored, error.message, askedAt);
    }
  }

  /**
   * The client id of an app that needs nothing from AuthWomp: it names itself by the address of its
   * document, and has a key to prove itself with. Undefined for others, and when nothing answers.
   */
  async ownIdAt(address: string): Promise<ClientId | undefined> {
    const source = { clientId: (address + DOCUMENT_PATH) as ClientId, origin: address };
    try {
      const { keys } = parseClientDocument(await this.#fetchFrom(address), source);
      return keys.length > 0 ? source.clientId : undefined;
    } catch (error) {
      if (!(error instanceof InvalidDocumentError)) throw error;
      return undefined;
    }
  }

  /** What the app asks for next to what is approved. Undefined while no document of it can be used. */
  review(client: Client): Review | undefined {
    const stored = this.#store.clientDocuments.find(client.id);
    const request = stored === undefined ? undefined : lastRequest(stored);
    if (stored === undefined || request === undefined) return undefined;
    const clients = this.#store.clients.list();
    // Another app may have taken its name or API since the document was read.
    if (conflictOf(request, sourceOf(stored), clients) !== undefined) return undefined;
    const review = reviewOf({
      client,
      request,
      origin: stored.address,
      installed: installedApis(clients),
    });
    if (stored.failure === undefined) return review;
    return { ...review, changes: review.changes.filter((change) => !endsSecret(change)) };
  }

  #parse(stored: StoredDocument, text: string): AppRequest {
    const source = sourceOf(stored);
    const request = parseClientDocument(text, source);
    const conflict = conflictOf(request, source, this.#store.clients.list());
    if (conflict !== undefined) throw new InvalidDocumentError(conflict);
    return request;
  }

  #applyOwnAddresses({ clientId, address }: StoredDocument): void {
    const client = this.#store.clients.find(clientId);
    if (client === undefined) return;
    const changes = this.review(client)?.changes ?? [];
    const own = changes.filter((change) => appliesByItself(change, address));
    if (own.length > 0) this.#store.clients.update(clientId, approve(client, own));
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

/** An app whose document is gone may be back at a version that knows only its secret. */
function endsSecret(change: Change): boolean {
  return change.kind === 'key' && change.endsSecret;
}

function sourceOf({ clientId, address }: StoredDocument): DocumentSource {
  return { clientId, origin: address };
}

/** What the last document asked for. Undefined without one, or when this version refuses it. */
function lastRequest(stored: StoredDocument): AppRequest | undefined {
  if (stored.text === undefined) return undefined;
  try {
    return parseClientDocument(stored.text, sourceOf(stored));
  } catch (error) {
    if (!(error instanceof InvalidDocumentError)) throw error;
    return undefined;
  }
}

/** An app that asks again for what is still approved needs no admin, so only the log tells. */
function logDifferences(stored: StoredDocument, request: AppRequest): void {
  const before = lastRequest(stored);
  if (before === undefined) return;
  for (const difference of differencesBetween(before, request)) {
    log.info(`The document of ${request.name} (${stored.clientId}) ${difference}`);
  }
}

function reasonFor(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `It did not answer within ${TIMEOUT_MS / 1000} seconds.`;
  }
  if (error instanceof ResponseTooLarge) return `It is larger than ${MAX_BYTES / 1024} KB.`;
  return `It could not be reached: ${describeNetworkError(error)}.`;
}
