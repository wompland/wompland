import { betaStageOf, rememberBetaHint } from './beta/hint.js';
import { checkSignIn } from './beta/silent.js';

/**
 * The hint paints the beta line first; AuthWomp then says who is signed in. Signing out does
 * not undo an application, so a signed-out answer leaves the line as it is.
 */
async function showSignedInStage() {
  const check = await checkSignIn();
  if (check.kind === 'signedIn') rememberBetaHint(betaStageOf(check.user.groups));
}

if (document.readyState === 'complete') void showSignedInStage();
else addEventListener('load', () => void showSignedInStage(), { once: true });
