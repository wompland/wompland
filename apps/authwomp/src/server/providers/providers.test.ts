import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gitHubProvider } from './github.ts';
import type { Fetch } from './provider.ts';
import { UpstreamError } from './provider.ts';
import { wordPressProvider } from './wordpress.ts';

const credentials = { clientId: 'id', clientSecret: 'secret' };
const redirectUri = 'https://auth.example/login/github/callback';

interface Call {
  url: string;
  body: string;
  headers: Headers;
}

/** A fetch that answers each URL with the given JSON and records what it was sent. */
function fakeFetch(answers: Record<string, unknown>): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: Fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = init?.body;
    calls.push({
      url,
      body: typeof body === 'string' || body instanceof URLSearchParams ? body.toString() : '',
      headers: new Headers(init?.headers),
    });
    if (!(url in answers)) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve(Response.json(answers[url]));
  };
  return { fetch, calls };
}

describe('GitHub', () => {
  const answers = {
    'https://github.com/login/oauth/access_token': { access_token: 'gh-token' },
    'https://api.github.com/user': {
      id: 42,
      login: 'ada',
      name: 'Ada Lovelace',
      avatar_url: 'https://avatars.example/42',
      html_url: 'https://github.com/ada',
    },
    'https://api.github.com/user/emails': [
      { email: 'Unverified@Example.com', verified: false, primary: false },
      { email: 'Other@Example.com', verified: true, primary: false },
      { email: 'Ada@Example.com', verified: true, primary: true },
    ],
  };

  it('asks for the profile and email scopes with the state and a PKCE challenge', () => {
    const url = new URL(
      gitHubProvider(credentials, fetch).authorizationUrl('st', redirectUri, 'challenge'),
    );
    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('state'), 'st');
    assert.equal(url.searchParams.get('redirect_uri'), redirectUri);
    assert.equal(url.searchParams.get('scope'), 'read:user user:email');
    assert.equal(url.searchParams.get('code_challenge'), 'challenge');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  });

  it('keeps only verified emails, primary first and lowercased', async () => {
    const { fetch } = fakeFetch(answers);
    const profile = await gitHubProvider(credentials, fetch).fetchProfile(
      'code',
      redirectUri,
      'verifier',
    );
    assert.deepEqual(profile, {
      provider: 'github',
      subject: '42',
      name: 'Ada Lovelace',
      username: 'ada',
      picture: 'https://avatars.example/42',
      profileUrl: 'https://github.com/ada',
      verifiedEmails: ['ada@example.com', 'other@example.com'],
    });
  });

  it('exchanges the code with the client credentials and PKCE verifier, and uses the token', async () => {
    const { fetch, calls } = fakeFetch(answers);
    await gitHubProvider(credentials, fetch).fetchProfile('code', redirectUri, 'verifier');
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), {
      client_id: 'id',
      client_secret: 'secret',
      code: 'code',
      redirect_uri: redirectUri,
      code_verifier: 'verifier',
    });
    assert.equal(calls[1]?.headers.get('authorization'), 'Bearer gh-token');
  });

  it('fails when GitHub refuses the code', async () => {
    const { fetch } = fakeFetch({
      ...answers,
      'https://github.com/login/oauth/access_token': { error: 'bad_verification_code' },
    });
    await assert.rejects(
      gitHubProvider(credentials, fetch).fetchProfile('code', redirectUri, 'verifier'),
      UpstreamError,
    );
  });
});

describe('WordPress.com', () => {
  const me = {
    ID: 7,
    display_name: 'Ada',
    username: 'adawp',
    avatar_URL: 'https://gravatar.example/avatar?s=96&d=identicon',
    profile_URL: 'https://gravatar.example/adawp',
    email: 'Ada@Example.com',
    email_verified: true,
  };
  const answers = (overrides: object = {}) => ({
    'https://public-api.wordpress.com/oauth2/token': { access_token: 'wp-token' },
    'https://public-api.wordpress.com/rest/v1.1/me': { ...me, ...overrides },
  });

  it('asks for the auth scope with the state', () => {
    const url = new URL(
      wordPressProvider(credentials, fetch).authorizationUrl('st', redirectUri, 'challenge'),
    );
    assert.equal(url.origin + url.pathname, 'https://public-api.wordpress.com/oauth2/authorize');
    assert.equal(url.searchParams.get('state'), 'st');
    assert.equal(url.searchParams.get('response_type'), 'code');
  });

  it('reads the profile and its verified email', async () => {
    const { fetch, calls } = fakeFetch(answers());
    const profile = await wordPressProvider(credentials, fetch).fetchProfile(
      'code',
      redirectUri,
      'verifier',
    );
    assert.deepEqual(profile, {
      provider: 'wordpress',
      subject: '7',
      name: 'Ada',
      username: 'adawp',
      picture: 'https://gravatar.example/avatar?s=500&d=identicon',
      profileUrl: 'https://gravatar.example/adawp',
      verifiedEmails: ['ada@example.com'],
    });
    const body = new URLSearchParams(calls[0]?.body);
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.equal(body.get('code'), 'code');
    assert.equal(body.get('client_secret'), 'secret');
  });

  it('reports no verified email when WordPress.com has not verified it', async () => {
    const { fetch } = fakeFetch(answers({ email_verified: false }));
    const profile = await wordPressProvider(credentials, fetch).fetchProfile(
      'code',
      redirectUri,
      'verifier',
    );
    assert.deepEqual(profile.verifiedEmails, []);
  });

  it('fails when the token exchange fails', async () => {
    const { fetch } = fakeFetch({});
    await assert.rejects(
      wordPressProvider(credentials, fetch).fetchProfile('code', redirectUri, 'verifier'),
      UpstreamError,
    );
  });
});
