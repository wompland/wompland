/** A body that passed the most bytes its reader would take. */
export class ResponseTooLarge extends Error {
  constructor(maxBytes: number) {
    super(`Response larger than ${maxBytes} bytes`);
  }
}

/** The body, read until it passes `maxBytes`, which throws and cancels the rest. */
export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new ResponseTooLarge(maxBytes);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The charset comes from the header, then the XML declaration, then UTF-8. */
export function decodeBody(bytes: Buffer, contentType: string): string {
  const prolog = bytes.subarray(0, 200).toString('latin1');
  const declared =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(prolog)?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
