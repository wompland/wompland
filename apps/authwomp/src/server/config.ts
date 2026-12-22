import { resolve } from 'node:path';
import { z } from 'zod';

export interface OAuthCredentials {
  clientId: string;
  clientSecret: string;
}

export type MailConfig =
  | { kind: 'console' }
  | { kind: 'smtp'; url: string; from: string }
  | { kind: 'brevo'; apiKey: string; from: string };

export interface Config {
  /** Public base URL with no trailing slash, such as `https://auth.wompland.com`. */
  issuer: string;
  port: number;
  databasePath: string;
  github: OAuthCredentials | undefined;
  wordpress: OAuthCredentials | undefined;
  /** Email links are off when this is undefined. */
  mail: MailConfig | undefined;
  /** Whether a reverse proxy in front sets X-Forwarded-For, so the client address is read from it. */
  trustProxy: boolean;
  /** Whether apps may be at private addresses, such as on a home network or on this machine. */
  allowPrivateNetworks: boolean;
  /** Whether to send traces and metrics; the OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
}

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const environmentSchema = z.object({
  AUTHWOMP_ISSUER: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, '')),
  PORT: z.coerce.number().int().positive().default(8788),
  AUTHWOMP_DB: z.string().default('data/authwomp.db'),
  GITHUB_CLIENT_ID: optional,
  GITHUB_CLIENT_SECRET: optional,
  WORDPRESS_CLIENT_ID: optional,
  WORDPRESS_CLIENT_SECRET: optional,
  AUTHWOMP_MAIL: z.enum(['smtp', 'brevo', 'console']).optional(),
  SMTP_URL: optional,
  BREVO_API_KEY: optional,
  AUTHWOMP_MAIL_FROM: optional,
  AUTHWOMP_TRUST_PROXY: z.enum(['0', '1']).default('0'),
  AUTHWOMP_ALLOW_PRIVATE_NETWORKS: z.enum(['0', '1']).default('0'),
  OTEL_EXPORTER_OTLP_ENDPOINT: optional,
});
type Environment = z.infer<typeof environmentSchema>;

/** Reads the configuration from the environment. Throws a readable error when it is invalid. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = environmentSchema.safeParse(env);
  if (!result.success) throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  const vars = result.data;
  return {
    issuer: vars.AUTHWOMP_ISSUER,
    port: vars.PORT,
    databasePath: resolve(vars.AUTHWOMP_DB),
    github: credentials(vars.GITHUB_CLIENT_ID, vars.GITHUB_CLIENT_SECRET),
    wordpress: credentials(vars.WORDPRESS_CLIENT_ID, vars.WORDPRESS_CLIENT_SECRET),
    mail: mailConfig(vars),
    trustProxy: vars.AUTHWOMP_TRUST_PROXY === '1',
    allowPrivateNetworks:
      vars.AUTHWOMP_ALLOW_PRIVATE_NETWORKS === '1' || isLocal(vars.AUTHWOMP_ISSUER),
    telemetry: vars.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined,
  };
}

function credentials(
  clientId: string | undefined,
  clientSecret: string | undefined,
): OAuthCredentials | undefined {
  if (clientId === undefined || clientSecret === undefined) return undefined;
  return { clientId, clientSecret };
}

function mailConfig(vars: Environment): MailConfig | undefined {
  switch (vars.AUTHWOMP_MAIL) {
    case undefined:
      return undefined;
    case 'console':
      return consoleMailConfig(vars.AUTHWOMP_ISSUER);
    case 'smtp':
      return {
        kind: 'smtp',
        url: required(vars, 'SMTP_URL'),
        from: required(vars, 'AUTHWOMP_MAIL_FROM'),
      };
    case 'brevo':
      return {
        kind: 'brevo',
        apiKey: required(vars, 'BREVO_API_KEY'),
        from: required(vars, 'AUTHWOMP_MAIL_FROM'),
      };
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function isLocal(issuer: string): boolean {
  return LOCAL_HOSTS.has(new URL(issuer).hostname);
}

/** The console mailer prints sign-in links to the log, where anyone who reads it could use them. */
function consoleMailConfig(issuer: string): MailConfig {
  if (!isLocal(issuer)) {
    throw new Error(
      `Invalid configuration: AUTHWOMP_MAIL=console logs sign-in links, so it only runs with a localhost or 127.0.0.1 issuer, not ${new URL(issuer).hostname}. Use smtp or brevo.`,
    );
  }
  return { kind: 'console' };
}

function required(vars: Environment, name: 'SMTP_URL' | 'BREVO_API_KEY' | 'AUTHWOMP_MAIL_FROM') {
  const value = vars[name];
  if (value === undefined) {
    throw new Error(`Invalid configuration: AUTHWOMP_MAIL=${vars.AUTHWOMP_MAIL} needs ${name}`);
  }
  return value;
}
