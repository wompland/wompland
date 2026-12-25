import type { Attributes } from '@opentelemetry/api';
import { DataPointType, MeterProvider, MetricReader } from '@opentelemetry/sdk-metrics';
import type { Hono } from 'hono';
import type { UpstreamProfile, User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import { hashToken } from '../core/ids.ts';
import { pkceChallenge } from '../core/pkce.ts';
import type { OutboundFetch } from '@wompland/outbound';
import { AgentDocuments } from './agent-documents.ts';
import { createApp } from './app.ts';
import { ClientDocuments } from './client-documents.ts';
import { SigningKeys } from './keys.ts';
import type { Mailer, MailMessage } from './mail/mailer.ts';
import { MailError } from './mail/mailer.ts';
import { AuthMetrics } from './metrics.ts';
import type { OAuthProvider } from './providers/provider.ts';
import { UpstreamError } from './providers/provider.ts';
import { SESSION_COOKIE } from './session.ts';
import type { ClientSettings } from './store/clients.ts';
import { Store } from './store/store.ts';

export const ISSUER = 'https://auth.example';

/** A clock that only moves when a test moves it. */
export class TestClock {
  ms = Date.parse('2026-01-01T00:00:00Z');
  readonly now = (): number => this.ms;

  advance(ms: number): void {
    this.ms += ms;
  }
}

export interface TestApp {
  app: Hono;
  store: Store;
  clock: TestClock;
  signingKeys: SigningKeys;
  clientDocuments: ClientDocuments;
  agentDocuments: AgentDocuments;
  /** The address every request comes from; a test may change it. */
  client: { ip: string };
  /** The total a counter has recorded with exactly these attributes. */
  counted: (name: string, attributes: Attributes) => Promise<number>;
}

export interface TestAppOptions {
  providers?: OAuthProvider[];
  mailer?: Mailer;
  /** How AuthWomp reaches the addresses of apps. By default there is nothing at any of them. */
  outbound?: OutboundFetch;
  assetsDir?: string;
}

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const clock = new TestClock();
  const store = new Store(':memory:', clock.now);
  const signingKeys = await SigningKeys.open(store.signingKeys, clock.now);
  const outbound = options.outbound ?? nothingThere;
  const clientDocuments = new ClientDocuments(store, outbound, clock.now);
  const agentDocuments = new AgentDocuments(store, outbound, clock.now);
  const client = { ip: '192.0.2.1' };
  const reader = new TestMetricReader();
  const app = createApp({
    issuer: ISSUER,
    store,
    signingKeys,
    clientDocuments,
    agentDocuments,
    now: clock.now,
    clientIp: () => client.ip,
    providers: options.providers ?? [],
    mailer: options.mailer,
    assetsDir: options.assetsDir,
    metrics: new AuthMetrics(new MeterProvider({ readers: [reader] }).getMeter('authwomp')),
  });
  return {
    app,
    store,
    clock,
    signingKeys,
    clientDocuments,
    agentDocuments,
    client,
    counted: (name, attributes) => counted(reader, name, attributes),
  };
}

const nothingThere: OutboundFetch = () => Promise.resolve(new Response('', { status: 404 }));

/** Collects on demand, so a test reads its counters without waiting for an export. */
class TestMetricReader extends MetricReader {
  protected onForceFlush(): Promise<void> {
    return Promise.resolve();
  }

  protected onShutdown(): Promise<void> {
    return Promise.resolve();
  }
}

async function counted(
  reader: MetricReader,
  name: string,
  attributes: Attributes,
): Promise<number> {
  const { resourceMetrics } = await reader.collect();
  const wanted = JSON.stringify(Object.entries(attributes).sort());
  for (const metric of resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics)) {
    if (metric.descriptor.name !== name || metric.dataPointType !== DataPointType.SUM) continue;
    const point = metric.dataPoints.find(
      ({ attributes: actual }) => JSON.stringify(Object.entries(actual).sort()) === wanted,
    );
    if (point !== undefined) return point.value;
  }
  return 0;
}

/**
 * A sign-in service that confirms whoever the test says. Its authorization URL
 * carries the state, and `fetchProfile` answers the code with `profiles[code]`.
 * Like GitHub, it refuses a code verifier that matches no PKCE challenge it was sent.
 */
export class FakeProvider implements OAuthProvider {
  readonly id = 'github';
  readonly label = 'GitHub';
  readonly profiles = new Map<string, UpstreamProfile>();
  readonly #challenges = new Set<string>();
  /** Whether a code was redeemed with a verifier that matched its challenge. */
  verified = false;

  authorizationUrl(state: string, redirectUri: string, codeChallenge: string): string {
    this.#challenges.add(codeChallenge);
    return `https://upstream.example/authorize?${new URLSearchParams({ state, redirect_uri: redirectUri }).toString()}`;
  }

  fetchProfile(code: string, _redirectUri: string, codeVerifier: string): Promise<UpstreamProfile> {
    if (!this.#challenges.has(pkceChallenge(codeVerifier))) {
      return Promise.reject(new UpstreamError('The code verifier matches no challenge'));
    }
    this.verified = true;
    const profile = this.profiles.get(code);
    if (profile === undefined) return Promise.reject(new UpstreamError(`Unknown code ${code}`));
    return Promise.resolve(profile);
  }
}

export interface SignedIn {
  user: User;
  /** The Cookie header that carries the session. */
  cookie: string;
}

let usernames = 0;

/**
 * Creates a user with a session, as if they had just signed in. They get a
 * username of their own unless `username` is null, as a new account has none.
 */
export function signIn(
  t: TestApp,
  user: { name?: string; isAdmin?: boolean; username?: string | null } = {},
): SignedIn {
  const created = t.store.accounts.create({
    name: user.name ?? 'Ada',
    isAdmin: user.isAdmin ?? false,
  });
  const username = user.username === undefined ? `womper-${++usernames}` : user.username;
  if (username !== null) t.store.accounts.setUsername(created.id, username);
  const signedIn = t.store.accounts.get(created.id);
  return { user: signedIn, cookie: `${SESSION_COOKIE}=${t.store.sessions.create(created.id)}` };
}

export const CLIENT_SECRET = 'client-secret';
export const REDIRECT_URI = 'https://app.example/callback';

export function registerClient(
  t: TestApp,
  kind: 'confidential' | 'public',
  settings: Partial<ClientSettings> = {},
): Client {
  return t.store.clients.create({
    name: 'App',
    redirectUris: [REDIRECT_URI],
    authentication:
      kind === 'confidential'
        ? { kind: 'secret', hash: hashToken(CLIENT_SECRET) }
        : { kind: 'public' },
    mayAskFor: [],
    mayConnect: false,
    isPartOfWompLand: false,
    access: { kind: 'everyone' },
    createdBy: t.store.accounts.create({ name: 'Admin', isAdmin: true }).id,
    ...settings,
  });
}

export const PKCE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
export const PKCE_CHALLENGE = pkceChallenge(PKCE_VERIFIER);

/** Headers for a form post from AuthWomp's own pages, which the CSRF check accepts. */
export function formHeaders(cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    origin: ISSUER,
  };
  if (cookie !== undefined) headers['cookie'] = cookie;
  return headers;
}

/** The Cookie header for the session a response started. */
export function sessionCookieOf(response: Response): string {
  const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(
    response.headers.get('set-cookie') ?? '',
  );
  if (match?.[1] === undefined) throw new Error('The response started no session');
  return `${SESSION_COOKIE}=${match[1]}`;
}

/** A mailer that keeps what it is sent, or fails when told to. */
export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  failing = false;

  send(message: MailMessage): Promise<void> {
    if (this.failing) return Promise.reject(new MailError('The mail server is down'));
    this.sent.push(message);
    return Promise.resolve();
  }

  /** The path and query of the link in the last message. */
  lastLink(): string {
    const match = /https:\/\/auth\.example(\S+)/.exec(this.sent.at(-1)?.text ?? '');
    if (match?.[1] === undefined) throw new Error('No link was sent');
    return match[1];
  }
}
