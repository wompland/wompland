/**
 * Conventional Commits, enforced by the husky `commit-msg` hook.
 *
 * release-please reads these messages to pick the next version and write the
 * changelog: `fix` releases a patch, `feat` a minor, and `feat!` or a
 * `BREAKING CHANGE:` footer a major.
 *
 * A scope is optional. A commit that names one must use one of these:
 *
 * - `authwomp`    apps/authwomp
 * - `tubewomp`    apps/tubewomp
 * - `riverwomp`   apps/riverwomp
 * - `opmlwomp`    apps/opmlwomp
 * - `readerwomp`  apps/readerwomp
 * - `sitewomp`    apps/sitewomp
 * - `pinwomp`     apps/pinwomp
 * - `client-address` packages/client-address
 * - `domain`      packages/domain
 * - `oidc-client` packages/oidc-client
 * - `outbound`    packages/outbound
 * - `rsscloud`    packages/rsscloud
 * - `settings`    packages/settings
 * - `shutdown`    packages/shutdown
 * - `sqlite`      packages/sqlite
 * - `styles`      packages/styles
 * - `telemetry`   packages/telemetry
 * - `branding`    sites/branding
 * - `deps`        dependency updates
 * - `ci`          GitHub Actions and git hooks
 * - `docs`        README and other documentation
 * - `release`     release-please and publishing
 *
 * Add a scope here for each new app or package.
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'authwomp',
        'tubewomp',
        'riverwomp',
        'opmlwomp',
        'readerwomp',
        'sitewomp',
        'pinwomp',
        'client-address',
        'domain',
        'oidc-client',
        'outbound',
        'rsscloud',
        'settings',
        'shutdown',
        'sqlite',
        'styles',
        'telemetry',
        'branding',
        'deps',
        'ci',
        'docs',
        'release',
      ],
    ],
  },
};
