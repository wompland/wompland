import type {
  AppScope,
  ClientDocument,
  DestinationName,
  PersonScope,
  WompScope,
} from '@wompland/domain';
import type { OidcConfig } from './config.ts';
import { publicHalf } from './own-secrets.ts';

/** What AuthWomp's admin and the app menu see of a womp. */
export interface AppDescription {
  /** Its name, such as `RiverWomp`. */
  name: string;
  /** The path of a square image, for the app menu. */
  logoPath?: string;
  /** The API that it offers other womps. */
  api?: DestinationName;
}

/** What a womp says it is, offers and asks for. */
export interface Declared {
  /**
   * Published at `/auth/client.json`, so that an admin of AuthWomp can approve the womp by its
   * address. Without it there is no such document, and an admin types these things in.
   */
  app?: AppDescription;
  /**
   * What the womp may do at other womps for the people who sign in to it. Someone
   * who signed in before this changed is signed in again when they load a page.
   */
  wompScopes?: PersonScope[];
  /** What the womp may do at other womps as itself. */
  appScopes?: AppScope[];
  /**
   * What the womp may do at other womps for the people who connect it, also while they are away.
   * A sign-in does not ask for these.
   */
  connectionScopes?: PersonScope[];
  /**
   * What agents, such as Claude, may ask people for at the womp's own MCP server, which is at
   * `/mcp`. Without them the womp has no MCP server.
   */
  agentScopes?: PersonScope[];
}

const SIGN_IN_SCOPES = ['openid', 'profile', 'email'];
/** The OpenID Connect scope that asks for a connection. */
const CONNECT_SCOPE = 'offline_access';

/** Holds the womp's code to what its document says, by refusing to use anything else. */
export class Declaration {
  /** The scopes at other womps that each sign-in asks for. */
  readonly wompScopes: string;
  readonly #declared: Declared;

  constructor(declared: Declared) {
    this.#declared = declared;
    this.wompScopes = (declared.wompScopes ?? []).join(' ');
  }

  /** The scopes of a sign-in. */
  get signInScopes(): string[] {
    return [...SIGN_IN_SCOPES, ...(this.#declared.wompScopes ?? [])];
  }

  /** The scopes of a request to connect the womp. */
  get connectScopes(): string[] {
    return ['openid', CONNECT_SCOPE, ...this.#connectionScopes];
  }

  /**
   * What a connection may do, from the `scope` that the provider granted. Undefined when it
   * signed the person in without connecting the womp, or allows none of what it asks for.
   */
  connectionScopesIn(granted: string): PersonScope[] | undefined {
    const scopes = granted.split(' ');
    if (!scopes.includes(CONNECT_SCOPE)) return undefined;
    const allowed = this.#connectionScopes.filter((scope) => scopes.includes(scope));
    return allowed.length === 0 ? undefined : allowed;
  }

  get #connectionScopes(): PersonScope[] {
    return this.#declared.connectionScopes ?? [];
  }

  /** What the womp publishes about itself, or undefined when it does not say what it is. */
  documentOf(
    { clientId, appUrl, clientKeys }: OidcConfig,
    redirectUri: string,
  ): ClientDocument | undefined {
    const { app, appScopes = [] } = this.#declared;
    if (app === undefined) return undefined;
    return {
      client_id: clientId,
      client_name: app.name,
      client_uri: `${appUrl}/`,
      ...(app.logoPath === undefined ? {} : { logo_uri: appUrl + app.logoPath }),
      redirect_uris: [redirectUri],
      scope: [
        ...this.signInScopes,
        ...this.#connectionScopes,
        ...appScopes,
        ...(this.#connectionScopes.length > 0 ? [CONNECT_SCOPE] : []),
      ].join(' '),
      ...(app.api === undefined ? {} : { wompland_api: app.api }),
      ...(clientKeys === undefined ? {} : { jwks: { keys: clientKeys.map(publicHalf) } }),
    };
  }

  requirePersonScope(scope: PersonScope): void {
    const { wompScopes = [] } = this.#declared;
    if (![...wompScopes, ...this.#connectionScopes].includes(scope)) {
      throw new Error(
        `Name ${scope} in wompScopes or connectionScopes to call another womp with it`,
      );
    }
  }

  requireAppScope(scope: AppScope): void {
    if (this.#declared.appScopes?.includes(scope) !== true) {
      throw new Error(`Name ${scope} in appScopes to call another womp with it`);
    }
  }

  /** A womp that does not say what it is publishes no API for its routes to differ from. */
  requireOwnScope(scope: WompScope): void {
    const { app } = this.#declared;
    if (app !== undefined && !scope.startsWith(`${app.api}.`)) {
      throw new Error(
        `${scope} is not a scope of this womp's own API (${app.api ?? 'it has none'})`,
      );
    }
  }
}
