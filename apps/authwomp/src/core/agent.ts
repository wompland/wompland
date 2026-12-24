import type { DestinationName, WompScope } from '@wompland/domain';
import { z } from 'zod';
import {
  InvalidDocumentError,
  parseFields,
  parseName,
  redirectOn,
  start,
} from './client-document.ts';
import type { Client } from './client.ts';
import { InvalidClientError, isLoopbackHttp, parseAppUrl } from './client.ts';
import type { ClientId, UserId } from './ids.ts';

/** Where a womp's MCP server is, on its own origin. */
const MCP_PATH = '/mcp';

/** A womp's MCP server. */
export interface McpServer {
  womp: Client;
  destination: DestinationName;
  /** What an agent calls the `resource`, and what its tokens name. */
  address: string;
}

/** A person's lasting permission for one agent at one womp's MCP server. */
export interface AgentGrant {
  id: string;
  userId: UserId;
  clientId: ClientId;
  /** The address of the MCP server. */
  resource: string;
  /** What the person agreed to. An admin may since have taken some of it from the agent. */
  wompScopes: WompScope[];
  connectedAt: string;
  lastUsedAt?: string;
}

/**
 * Whether the app is an agent: an outside app, such as Claude, that people connect to a womp's
 * MCP server. Its client id is the address of the document it publishes. A womp can name itself
 * that way too, but has a key.
 */
export function isAgent({ id, authentication }: Pick<Client, 'id' | 'authentication'>): boolean {
  return authentication.kind === 'public' && URL.canParse(id);
}

/** The MCP server at exactly this address, if a womp in `clients` can have one there. */
export function mcpServerAt(address: string, clients: Client[]): McpServer | undefined {
  for (const womp of clients) {
    if (womp.api !== undefined && womp.api.address + MCP_PATH === address) {
      return { womp, destination: womp.api.destination, address };
    }
  }
  return undefined;
}

/**
 * An agent on the person's own computer listens on whichever port is free, so the port of a
 * loopback address does not count (RFC 8252, section 7.3).
 */
export function isAgentRedirect(agent: Client, redirectUri: string): boolean {
  if (agent.redirectUris.includes(redirectUri)) return true;
  if (!isOnThisComputer(redirectUri)) return false;
  return agent.redirectUris.some(
    (uri) => isOnThisComputer(uri) && withoutPort(uri) === withoutPort(redirectUri),
  );
}

export function isOnThisComputer(redirectUri: string): boolean {
  const url = URL.parse(redirectUri);
  return url !== null && isLoopbackHttp(url);
}

function withoutPort(uri: string): string {
  const url = new URL(uri);
  url.port = '';
  return url.href;
}

/** Parses the address of an agent's document, as an admin typed it. */
export function parseAgentAddress(text: string): ClientId {
  const address = parseAppUrl('Address', text);
  if (address === undefined) throw new InvalidClientError('Address is missing.');
  const { pathname, hash, username, password } = new URL(address);
  // The agent sends its client id as it writes it, so nothing may be left to rewrite.
  if (address !== text.trim() || pathname === '/' || hash + username + password !== '') {
    throw new InvalidClientError('Address must be the full address of the document.');
  }
  return address as ClientId;
}

export function isAgentAddress(text: string): boolean {
  try {
    return parseAgentAddress(text) === text;
  } catch {
    return false;
  }
}

/** What an agent's document says about it. */
export interface AgentDescription {
  name: string;
  redirectUris: string[];
}

/** The names of RFC 7591, as an OAuth Client ID Metadata Document uses them. */
const documentSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  redirect_uris: z.array(z.string()).min(1),
  token_endpoint_auth_method: z.string().default('none'),
});

/** Reads an agent's document. Throws an InvalidDocumentError when any of it cannot be used. */
export function parseAgentDocument(text: string, clientId: ClientId): AgentDescription {
  const document = parseFields(text, documentSchema);
  if (document.client_id !== clientId) {
    throw new InvalidDocumentError(`It is for another client id, ${start(document.client_id)}.`);
  }
  if (document.token_endpoint_auth_method !== 'none') {
    throw new InvalidDocumentError('It is for an app that proves who it is, which no agent does.');
  }
  const { origin } = new URL(clientId);
  return {
    name: parseName(document.client_name),
    redirectUris: [...new Set(document.redirect_uris)].map((uri) =>
      isOnThisComputer(uri) ? redirectOn(new URL(uri).origin, uri) : redirectOn(origin, uri),
    ),
  };
}
