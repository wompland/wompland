import type { OutboundFetch } from '@wompland/outbound';
import { describeNetworkError, readLimited, ResponseTooLarge } from '@wompland/outbound';
import { InvalidDocumentError } from '../core/client-document.ts';

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 16 * 1024;

/** The text of an app's document. Throws an InvalidDocumentError when there is nothing to read, whatever the reason. */
export async function fetchDocument(outbound: OutboundFetch, url: string): Promise<string> {
  let response: Response;
  let body: Buffer;
  try {
    response = await outbound(url, {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await readLimited(response, MAX_BYTES);
  } catch (error) {
    throw new InvalidDocumentError(reasonFor(error));
  }
  if (response.status !== 200) {
    throw new InvalidDocumentError(`${new URL(url).pathname} answered ${response.status}.`);
  }
  return body.toString('utf8');
}

function reasonFor(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `It did not answer within ${TIMEOUT_MS / 1000} seconds.`;
  }
  if (error instanceof ResponseTooLarge) return `It is larger than ${MAX_BYTES / 1024} KB.`;
  return `It could not be reached: ${describeNetworkError(error)}.`;
}
