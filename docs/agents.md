# How agents sign in to a womp

This is the design for #205 and #206. An **agent** is an outside app, such as Claude, that
works in a womp for a person. It uses the womp's MCP server, and signs in through AuthWomp.
[How womps authorize calls to each other](authorization.md) is the design that this one
adds to.

Each womp has its own MCP server, at `/mcp`. A person can then connect an agent to one womp
and not to another, and a token for one womp does nothing at the next.

## Rules

1. A person connects an agent with only the address of the MCP server. No admin adds it first.
2. The person always sees a page before an agent gets anything. The page names the site that the
   agent comes from. AuthWomp does not remember an earlier answer.
3. An agent gets what the person agrees to, and never more than the person may do.
4. A grant is for one person, one agent and one womp. The same person can have several,
   because Claude has one client id for every womp and every computer.
5. A token for `/mcp` works only there. The routes that other womps call refuse it, and `/mcp`
   refuses the tokens of other womps.
6. The womp still checks each call: that the person agreed to it, and that the data is theirs.

## How AuthWomp knows an agent

An agent has no secret. Its client id is the address of a JSON document that its maker
publishes, called a Client ID Metadata Document. These are Claude's:

| Agent                                 | Address                                               |
| ------------------------------------- | ----------------------------------------------------- |
| Claude on the web, desktop and mobile | `https://claude.ai/oauth/mcp-oauth-client-metadata`   |
| Claude Code                           | `https://claude.ai/oauth/claude-code-client-metadata` |

Anyone can publish such a document, with any name in it. These rules follow from that:

- AuthWomp reads the document of a new agent only for someone who has signed in. It refuses
  addresses on private networks.
- AuthWomp stores the agent when the first person agrees to it. A visit alone stores nothing.
- The page names the agent's site, because another agent can have the same name.
- An agent cannot have the name of an app that is registered here. An agent does not keep an app
  from getting a name.
- AuthWomp sends nobody to an agent's site before they have answered the page that names it, or
  after they sign out. Otherwise a link to AuthWomp could lead anywhere. So it shows errors itself,
  and it ignores `prompt=none`.
- An app that has keys cannot be an agent. Otherwise someone could connect a womp that no admin has
  added yet, and so take its client id.

AuthWomp reads the document again once a day, and when an admin opens the agent's page.

An admin finds each connected agent in `/admin`. To keep one out, let only some groups use it, or
none. Admins can still use it. Deleting it disconnects it for everyone, but it comes back when someone connects it again.

| In the document              | What AuthWomp does                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| `client_id`                  | Has to be the address itself                                                         |
| `client_name`                | Is taken once. A later change is ignored, because people trust the name              |
| `redirect_uris`              | Has to be on the document's own site, or on the person's computer. Changes are taken |
| `token_endpoint_auth_method` | Has to be `none`, or absent                                                          |
| `jwks`                       | Has to be absent                                                                     |

A document that cannot be used changes nothing.

## Signing in

1. The agent calls `/mcp` without a token. The womp answers 401, with the address of its
   metadata in `WWW-Authenticate` ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)).
2. The metadata names AuthWomp and the womp's scopes.
3. The agent sends the person to `/authorize` with PKCE, and with the address of the MCP server
   as `resource` ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)).
4. AuthWomp asks the person to sign in, if they have not, and then reads the agent's document.
5. AuthWomp shows what the agent will be able to do, in which womp, and where the person goes
   next. For an agent on the person's computer the page warns that any program there can use
   the agent's name.
6. The agent trades the code for an access token and a refresh token.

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

An agent gets no new tokens while the person may not use the agent or the womp. A token that it
already has works until it expires, for up to 15 minutes.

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
- **An admin adding each agent first.** The admin had to find the address of the agent's document
  and tick scopes, and then the person was asked about the same scopes again.
- **Using connections for agents.** There is one connection for each person and app, so connecting
  Claude to a second womp would end the first.
