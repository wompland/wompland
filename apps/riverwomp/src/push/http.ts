import type { Config } from '../config.ts';
import { readLimited, ResponseTooLarge } from '../fetch.ts';
import { describeNetworkError, outboundFetchFor } from '../net/outbound.ts';
import type { Outcome } from './context.ts';

export interface FormRequest {
  url: string;
  form: Record<string, string>;
  accept: string;
}

export type PostForm = (request: FormRequest) => Promise<Outcome>;

/**
 * A hub answers with an empty 202 and a cloud server with a one-line notifyResult.
 * The server is the one a feed names, so a longer reply is an error, read no further.
 */
export const MAX_REPLY_BYTES = 64 * 1024;

/** The one outbound call push makes: a form POST with River's user agent and timeout. */
export function createPostForm(
  config: Pick<Config, 'userAgent' | 'fetchTimeoutMs' | 'allowPrivateNetworks'>,
): PostForm {
  const outbound = outboundFetchFor(config);
  return async ({ url, form, accept }) => {
    try {
      const res = await outbound(url, {
        method: 'POST',
        headers: { accept, 'user-agent': config.userAgent },
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(config.fetchTimeoutMs),
      });
      if (!res.ok) return { ok: false, error: httpError(res, await errorBody(res)) };
      return {
        ok: true,
        body: (await readLimited(res, MAX_REPLY_BYTES)).toString('utf8'),
      };
    } catch (err) {
      return { ok: false, error: describeNetworkError(err) };
    }
  };
}

/** A refusal's body, or nothing when it is too long to read: the status says enough. */
async function errorBody(res: Response): Promise<string> {
  try {
    return (await readLimited(res, MAX_REPLY_BYTES)).toString('utf8');
  } catch (err) {
    if (err instanceof ResponseTooLarge) return '';
    throw err;
  }
}

function httpError(res: Response, body: string): string {
  const detail = body.trim().slice(0, 200);
  return detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`;
}
