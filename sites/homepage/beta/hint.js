import { applicantsGroup, betaHintKey, testersGroup } from './config.js';

/** @typedef {'applied' | 'admitted'} BetaStage */

/**
 * How far someone has come, by their AuthWomp groups. Someone let in counts as let in even if
 * they also applied.
 * @param {string[]} groups
 * @returns {BetaStage | null}
 */
export function betaStageOf(groups) {
  if (groups.includes(testersGroup)) return 'admitted';
  if (groups.includes(applicantsGroup)) return 'applied';
  return null;
}

/**
 * Shows the stage on this page at once, and remembers it in this browser for the next first
 * paint. A hint only: sign-in stays the source of truth.
 * @param {BetaStage | null} stage
 */
export function rememberBetaHint(stage) {
  const root = document.documentElement;
  if (stage === null) delete root.dataset.beta;
  else root.dataset.beta = stage;
  try {
    if (stage === null) localStorage.removeItem(betaHintKey);
    else localStorage.setItem(betaHintKey, stage);
  } catch {
    // Storage can be blocked. The hint is a nicety, so the page carries on without it.
  }
}
