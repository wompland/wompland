import { startEntryForm } from './entry-form.ts';
import { guardForms, saveWithKeys, startComposer, startRows, submitOnChoice } from './forms.ts';
import { followLiveStatus } from './live-status.ts';
import { startMediaPage } from './media-library.ts';

startMediaPage();
startEntryForm();
startRows();
startComposer();
submitOnChoice();
guardForms();
saveWithKeys();
void followLiveStatus();
