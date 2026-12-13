import { loadConfig, type Config } from '../../src/config.ts';

/** The configuration without sign-in, which needs RIVERWOMP_OPEN. */
export function openConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ RIVERWOMP_OPEN: '1', ...env });
}
