/**
 * What the husky `pre-commit` hook runs, on staged files only.
 */
export default {
  '*.{ts,tsx,mts,cts,js,mjs,cjs}': ['eslint --fix --no-warn-ignored', 'prettier --write'],
  '*.{json,md,yml,yaml,css}': ['prettier --write --ignore-unknown'],
};
