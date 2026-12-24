import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * One flat config for the whole workspace.
 *
 * Type-checked rules read types from the nearest `tsconfig.json`, so every
 * `.ts` file must belong to a package or app.
 *
 * typescript-eslint does not support TypeScript 7 yet, so the workspace root
 * keeps TypeScript 6 for linting only. Each package and app type checks with
 * its own TypeScript 7. Remove the root pin once typescript-eslint supports 7.
 */
export default tseslint.config(
  {
    name: 'wompland/ignores',
    // sites/branding runs in the browser and has never been linted.
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.turbo/**',
      'sites/branding/**',
      'sites/homepage/assets/vendor/**',
    ],
  },

  {
    name: 'wompland/javascript',
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      sourceType: 'module',
      globals: globals.node,
    },
  },

  {
    name: 'wompland/typescript',
    files: ['**/*.ts', '**/*.tsx'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: globals.node,
    },
    rules: {
      // `_` marks a binding that exists only to be skipped.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      // Drop a promise on purpose with `void`. node:test's `describe` and `it`
      // return promises that the runner awaits itself.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          ignoreVoid: true,
          allowForKnownSafeCalls: [
            {
              from: 'package',
              package: 'node:test',
              name: ['after', 'afterEach', 'before', 'beforeEach', 'describe', 'it', 'test'],
            },
          ],
        },
      ],
    },
  },

  {
    name: 'tubewomp/admin',
    files: ['apps/tubewomp/src/admin/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      // The admin runs in the browser, so it may load only the core modules that
      // run there. The rest import jsdom and other Node-only code.
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: String.raw`/core/(?!dropped-items\.ts$|ports\.ts$|published-path\.ts$|formats/index\.ts$)`,
              allowTypeImports: true,
              message:
                'The admin may load only core/dropped-items.ts, core/ports.ts, core/published-path.ts and core/formats/index.ts at runtime.',
            },
          ],
        },
      ],
    },
  },

  {
    name: 'riverwomp/client',
    files: ['apps/riverwomp/public/client/**/*.js'],
    languageOptions: { globals: globals.browser },
  },

  {
    name: 'homepage/scripts',
    files: ['sites/homepage/**/*.js'],
    languageOptions: { globals: globals.browser },
  },

  {
    // Vitest's matchers return `any`, and its fakes often have nothing to await.
    name: 'riverwomp/tests',
    files: ['apps/riverwomp/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },

  {
    name: 'wompland/server-logs',
    files: [
      'apps/*/src/server/**/*.ts',
      'apps/{riverwomp,opmlwomp,readerwomp,sitewomp}/src/**/*.ts',
      'packages/*/src/**/*.ts',
    ],
    // The log itself, the development mailer, whose sign-in links must not be sent anywhere, and
    // commands that answer whoever runs them.
    ignores: [
      '**/*.test.ts',
      'apps/{riverwomp,opmlwomp,readerwomp,sitewomp}/src/client/**',
      'packages/telemetry/src/log.ts',
      'apps/authwomp/src/server/mail/console.ts',
      'packages/oidc-client/src/change-key.ts',
      'apps/readerwomp/src/compare-feeds.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'console',
          message: 'Use log from @wompland/telemetry, which also sends the line to OpenTelemetry.',
        },
      ],
    },
  },

  // Last, so it switches off every rule that prettier already decides.
  prettierConfig,
);
