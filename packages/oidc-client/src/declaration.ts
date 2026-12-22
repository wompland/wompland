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
  /** Whether people can connect the womp, so that it can act for them while they are away. */
  keepsConnections?: boolean;
}

const SIGN_IN_SCOPES = ['openid', 'profile', 'email'];

/** Holds the womp's code to what its document says, by refusing to use anything else. */
export class Declaration {
  /** The scopes at other womps that each sign-in asks for. */
  readonly wompScopes: string;
  readonly #declared: Declared;

  constructor(declared: Declared) {
    this.#declared = declared;
    this.wompScopes = (declared.wompScopes ?? []).join(' ');
  }

  /** The `scope` of a sign-in. */
  get signInScope(): string {
    return [...SIGN_IN_SCOPES, ...(this.#declared.wompScopes ?? [])].join(' ');
  }

  /** What the womp publishes about itself, or undefined when it does not say what it is. */
  documentOf(
    { clientId, appUrl, clientKeys }: OidcConfig,
    redirectUri: string,
  ): ClientDocument | undefined {
    const { app, appScopes = [], keepsConnections = false } = this.#declared;
    if (app === undefined) return undefined;
    return {
      client_id: clientId,
      client_name: app.name,
      client_uri: `${appUrl}/`,
      ...(app.logoPath === undefined ? {} : { logo_uri: appUrl + app.logoPath }),
      redirect_uris: [redirectUri],
      scope: [this.signInScope, ...appScopes, ...(keepsConnections ? ['offline_access'] : [])].join(
        ' ',
      ),
      ...(app.api === undefined ? {} : { wompland_api: app.api }),
      ...(clientKeys === undefined ? {} : { jwks: { keys: clientKeys.map(publicHalf) } }),
    };
  }

  requirePersonScope(scope: PersonScope): void {
    if (this.#declared.wompScopes?.includes(scope) !== true) {
      throw new Error(`Name ${scope} in wompScopes to call another womp with it`);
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
