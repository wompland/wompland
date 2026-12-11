/**
 * Conventional Commits, enforced by the husky `commit-msg` hook.
 *
 * release-please reads these messages to pick the next version and write the
 * changelog: `fix` releases a patch, `feat` a minor, and `feat!` or a
 * `BREAKING CHANGE:` footer a major.
 *
 * A scope is optional. A commit that names one must use one of these:
 *
 * - `authwomp` apps/authwomp
 * - `tubewomp` apps/tubewomp
 * - `domain`   packages/domain
 * - `branding` sites/branding
 * - `homepage` sites/homepage
 * - `deps`     dependency updates
 * - `ci`       GitHub Actions and git hooks
 * - `docs`     README and other documentation
 * - `release`  release-please and publishing
 *
 * Add a scope here for each new app or package.
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      ['authwomp', 'tubewomp', 'domain', 'branding', 'homepage', 'deps', 'ci', 'docs', 'release'],
    ],
  },
};
