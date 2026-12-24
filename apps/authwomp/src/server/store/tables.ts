export const TABLES = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    picture TEXT,
    is_admin INTEGER NOT NULL,
    primary_email TEXT,
    created_at TEXT NOT NULL,
    blocked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS identities (
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users (id),
    verified_emails TEXT NOT NULL,
    username TEXT,
    profile_url TEXT,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    PRIMARY KEY (provider, subject)
  );
  CREATE INDEX IF NOT EXISTS identities_by_user ON identities (user_id);
  CREATE TABLE IF NOT EXISTS passkeys (
    credential_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id),
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    transports TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    secret_hash TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    access TEXT NOT NULL DEFAULT 'everyone',
    home_url TEXT,
    logo_url TEXT
  );
  CREATE TABLE IF NOT EXISTS user_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    is_default INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS user_groups_one_default ON user_groups (is_default)
    WHERE is_default = 1;
  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES user_groups (id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, group_id)
  );
  CREATE TABLE IF NOT EXISTS client_groups (
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES user_groups (id) ON DELETE CASCADE,
    PRIMARY KEY (client_id, group_id)
  );
  CREATE TABLE IF NOT EXISTS client_scopes (
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    PRIMARY KEY (client_id, scope)
  );
  CREATE TABLE IF NOT EXISTS client_keys (
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    kid TEXT NOT NULL,
    x TEXT NOT NULL,
    y TEXT NOT NULL,
    PRIMARY KEY (client_id, kid)
  );
  CREATE TABLE IF NOT EXISTS client_documents (
    client_id TEXT PRIMARY KEY REFERENCES clients (id) ON DELETE CASCADE,
    address TEXT NOT NULL UNIQUE,
    document TEXT,
    read_at TEXT,
    failing_since TEXT,
    failure TEXT
  );
  CREATE TABLE IF NOT EXISTS signing_keys (
    kid TEXT PRIMARY KEY,
    private_jwk TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    scopes TEXT NOT NULL,
    nonce TEXT,
    code_challenge TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS redeemed_codes (
    code_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    code_hash TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    code_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS connections (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    womp_scopes TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    connected_at TEXT NOT NULL,
    last_used_at TEXT,
    PRIMARY KEY (user_id, client_id)
  );
  CREATE TABLE IF NOT EXISTS agent_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    resource TEXT NOT NULL,
    womp_scopes TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    previous_hash TEXT,
    renewal_key TEXT NOT NULL,
    renewed_at INTEGER NOT NULL,
    code_hash TEXT NOT NULL,
    connected_at TEXT NOT NULL,
    last_used_at TEXT,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_grants_by_user ON agent_grants (user_id);
  CREATE TABLE IF NOT EXISTS email_sends (
    email TEXT NOT NULL,
    ip TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS email_sends_by_email ON email_sends (email);
  CREATE INDEX IF NOT EXISTS email_sends_by_ip ON email_sends (ip);
  CREATE TABLE IF NOT EXISTS email_templates (
    key TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    to_addresses TEXT NOT NULL,
    to_signed_in_user INTEGER NOT NULL,
    reply_to_signed_in_user INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    add_sender_to TEXT REFERENCES user_groups (id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS email_template_clients (
    template_key TEXT NOT NULL REFERENCES email_templates (key) ON DELETE CASCADE ON UPDATE CASCADE,
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    PRIMARY KEY (template_key, client_id)
  );
  CREATE TABLE IF NOT EXISTS template_sends (
    user_id TEXT NOT NULL,
    template_key TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS template_sends_by_user ON template_sends (user_id, template_key);
  CREATE TABLE IF NOT EXISTS tickets (
    id_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`;

/** Columns added since a table was first released, for databases made before them. */
export const ADDED_COLUMNS = [
  ['users', 'username', 'TEXT'],
  ['users', 'primary_email', 'TEXT'],
  ['users', 'blocked_at', 'TEXT'],
  ['clients', 'access', "TEXT NOT NULL DEFAULT 'everyone'"],
  ['clients', 'home_url', 'TEXT'],
  ['clients', 'logo_url', 'TEXT'],
  ['clients', 'api_destination', 'TEXT'],
  ['clients', 'api_address', 'TEXT'],
  ['clients', 'may_connect', 'INTEGER NOT NULL DEFAULT 0'],
  ['clients', 'part_of_wompland', 'INTEGER NOT NULL DEFAULT 0'],
  ['codes', 'connects', 'INTEGER NOT NULL DEFAULT 0'],
  // Beside `scopes`, not in it, so that an older AuthWomp can still read these rows after a rollback.
  ['codes', 'womp_scopes', "TEXT NOT NULL DEFAULT '[]'"],
  ['refresh_tokens', 'womp_scopes', "TEXT NOT NULL DEFAULT '[]'"],
  ['codes', 'resource', 'TEXT'],
  // 0 marks a key made before keys could be rotated.
  ['signing_keys', 'signs_from', 'INTEGER NOT NULL DEFAULT 0'],
  ['access_tokens', 'code_hash', "TEXT NOT NULL DEFAULT ''"],
  ['email_templates', 'add_sender_to', 'TEXT REFERENCES user_groups (id) ON DELETE SET NULL'],
] as const;

/** Indexes on added columns, made once the columns are there. */
export const ADDED_INDEXES = `
  CREATE UNIQUE INDEX IF NOT EXISTS users_by_username ON users (username);
  CREATE UNIQUE INDEX IF NOT EXISTS clients_by_api_address ON clients (api_address);
`;

/** Tables whose rows are deleted once their `expires_at` passes. */
export const EXPIRING_TABLES = [
  'sessions',
  'codes',
  'access_tokens',
  'refresh_tokens',
  'agent_grants',
  'email_sends',
  'template_sends',
  'tickets',
] as const;

/** What a redeemed code led to. While any of it is left, using the code again has to end it. */
export const TABLES_FROM_A_CODE = ['refresh_tokens', 'connections', 'agent_grants'] as const;
