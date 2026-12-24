# How agents sign in to a womp

This is the design for #205 and #206. An **agent** is an outside app, such as Claude, that
works in a womp for a person. It uses the womp's MCP server, and signs in through AuthWomp.
[How womps authorize calls to each other](authorization.md) is the design that this one
adds to.

Each womp has its own MCP server, at `/mcp`. A person can then connect an agent to one womp
and not to another, and a token for one womp does nothing at the next.

## Rules

1. An admin adds each agent once, in AuthWomp's `/admin`. A stranger cannot register one.
2. The person always sees a page before an agent gets anything. AuthWomp does not remember an
   earlier answer.
3. A grant is for one person, one agent and one womp. The same person can have several,
   because Claude has one client id for every womp and every computer.
4. A token for `/mcp` works only there. The routes that other womps call refuse it, and `/mcp`
   refuses the tokens of other womps.
5. The womp still checks each call: that the person agreed to it, and that the data is theirs.

## Adding an agent

An agent has no secret. Its client id is the address of a JSON document that its maker
publishes, called a Client ID Metadata Document. These are Claude's:

| Agent                                 | Address                                               |
| ------------------------------------- | ----------------------------------------------------- |
| Claude on the web, desktop and mobile | `https://claude.ai/oauth/mcp-oauth-client-metadata`   |
| Claude Code                           | `https://claude.ai/oauth/claude-code-client-metadata` |

In `/admin`, choose **Add an agent**, paste the address, tick what the agent may ask people
for, and choose who may use it. When a womp gets a new scope, tick it here too.

AuthWomp reads the document then, once a day, and when an admin opens the agent's page. It never
reads a document because someone started a sign-in, so nobody can make it fetch an address.

| In the document              | What AuthWomp does                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| `client_id`                  | Has to be the address itself                                                         |
| `client_name`                | Is taken once. A later change is ignored, because people trust the name              |
| `redirect_uris`              | Has to be on the document's own site, or on the person's computer. Changes are taken |
| `token_endpoint_auth_method` | Has to be `none`, or absent                                                          |

A document that cannot be used changes nothing.

## Signing in

1. The agent calls `/mcp` without a token. The womp answers 401, with the address of its
   metadata in `WWW-Authenticate` ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)).
2. The metadata names AuthWomp and the womp's scopes.
3. The agent sends the person to `/authorize` with PKCE, and with the address of the MCP server
   as `resource` ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)).
4. AuthWomp shows what the agent will be able to do, in which womp, and where the person goes
   next. For an agent on the person's computer the page warns that any program there can use
   the agent's name.
5. The agent trades the code for an access token and a refresh token.

`/authorize` refuses a `resource` that is not the MCP server of a registered womp, and scopes of
any other womp. The womp has to have its API address set in `/admin`. An agent gets no ID token,
because it signs nobody in.

An agent on the person's computer listens on any free port, so AuthWomp ignores the port of a
`localhost` redirect URI ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252)). It does so for
agents only.

## Tokens

The access token is the same kind of JWT that womps use, with `<APP_URL>/mcp` as `aud`. It lasts
15 minutes. Claude renews a token when less than 5 minutes are left, so with the 5 minutes that
womps use it would renew before every call.

Each use of a refresh token replaces it. An old one that comes back means that someone copied it,
so the grant ends. For one minute the old one gets the same answer again, so an agent
that lost the answer does not lose the grant.

## What ends a grant

- The person clicks **Disconnect** on their account page.
- The agent does not use it for 90 days.
- An old refresh token comes back, or the code is used again.
- An admin blocks or deletes the account, or deletes the agent.

An agent gets no new tokens while the person may not use the agent or the womp, or while an
admin has taken away all the scopes. In each case a token that it already has works until
it expires, for up to 15 minutes.

## In a womp

Name the scopes in `agentScopes` and put `requireAgentToken` in front of `/mcp`. The
[README of `@wompland/oidc-client`](../packages/oidc-client/README.md#offering-an-mcp-server)
has an example.

## What was not chosen

- **One MCP server for all womps.** Its token would open everything, and people could not choose
  womps one by one. Claude looks up tools when it needs them, so separate servers do not fill
  a conversation with tools. A womp that calls the others over
  [connections](authorization.md#connections) can still be added later.
- **Letting agents register themselves** (RFC 7591). The latest MCP specification deprecates it,
  and it would let strangers write to AuthWomp's database.
- **Using connections for agents.** There is one connection for each person and app, so connecting
  Claude to a second womp would end the first.
