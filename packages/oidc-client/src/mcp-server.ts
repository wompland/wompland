import type { PersonScope } from '@wompland/domain';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { OidcConfig } from './config.ts';
import type { Declared } from './declaration.ts';

const MCP_PATH = '/mcp';
const METADATA_PATH = '/.well-known/oauth-protected-resource';

/** What agents need to know about a womp's MCP server before they can sign in. */
export interface McpServer {
  /** Its address, which every token for it names. */
  resource: string;
  metadataUrl: string;
  issuer: string;
  /** The womp's name, if it says what it is. */
  name: string | undefined;
  scopes: PersonScope[];
}

/** Undefined for a womp that offers agents nothing. */
export function mcpServerOf({
  config: { appUrl, issuer },
  app,
  agentScopes = [],
}: Declared & { config: OidcConfig }): McpServer | undefined {
  if (agentScopes.length === 0) return undefined;
  return {
    resource: appUrl + MCP_PATH,
    metadataUrl: appUrl + METADATA_PATH + MCP_PATH,
    issuer,
    name: app?.name,
    scopes: agentScopes,
  };
}

/** Says which server gives out tokens (RFC 9728). An agent that got no address for it tries both of these. */
export function metadataRoutes({ resource, issuer, name, scopes }: McpServer): Hono {
  const metadata = {
    resource,
    ...(name === undefined ? {} : { resource_name: name }),
    authorization_servers: [issuer],
    scopes_supported: scopes,
    bearer_methods_supported: ['header'],
  };
  const routes = new Hono();
  for (const path of [METADATA_PATH + MCP_PATH, METADATA_PATH]) {
    // An agent that runs in a browser reads it from its own origin.
    routes.get(path, cors(), (c) => c.json(metadata));
  }
  return routes;
}
