import { resolve } from 'node:path';
import type { OidcSettings } from '@wompland/oidc-client';
import { loadOidcConfig } from '@wompland/oidc-client';
import { z } from 'zod';

import manifest from '../../package.json' with { type: 'json' };

export interface Config {
  port: number;
  databasePath: string;
  /** Sign-in with AuthWomp; when undefined, the admin and /api are open, which TUBEWOMP_OPEN=1 allows. */
  signIn: OidcSettings | undefined;
  /** Whether to send traces and metrics; the OpenTelemetry SDK reads the rest of its OTEL_* settings itself. */
  telemetry: boolean;
  /** Sent with every page and robots.txt request. */
  userAgent: string;
  /** From RIVERWOMP_URL. When set, RiverWomp is asked each day which published feeds are broken. */
  riverWompOrigin: string | undefined;
}

const environmentSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  TUBEWOMP_DB: z.string().default('data/tubewomp.db'),
  TUBEWOMP_OPEN: z.enum(['0', '1']).default('0'),
  RIVERWOMP_URL: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.url({ protocol: /^https?$/ }).optional())
    .transform((url) => url && new URL(url).origin),
  OTEL_EXPORTER_OTLP_ENDPOINT: z
    .string()
    .optional()
    .transform((value) => value || undefined),
});

/** Reads the configuration from the environment. Throws a readable error when it is invalid. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = environmentSchema.safeParse(env);
  if (!result.success) throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  const vars = result.data;
  const signIn = loadOidcConfig(env);
  if (signIn === undefined && vars.TUBEWOMP_OPEN !== '1') {
    throw new Error(
      'Invalid configuration: set the OIDC_* sign-in variables, or TUBEWOMP_OPEN=1 to run with the admin open to anyone, for local use.',
    );
  }
  return {
    port: vars.PORT,
    databasePath: resolve(vars.TUBEWOMP_DB),
    signIn,
    telemetry: vars.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined,
    userAgent: `TubeWomp/${manifest.version} (+https://tube.wompland.com)`,
    riverWompOrigin: vars.RIVERWOMP_URL,
  };
}
