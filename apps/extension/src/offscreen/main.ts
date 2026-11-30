// Offscreen document entry (B7): background runs. Offscreen documents only have chrome.runtime, so storage is
// bridged to the service worker before anything reads it, then Firebase starts (LLD §11.6) and RUN/RESUME
// are answered through the run queue. The Once app's scheduled runs (HY_RUN) have their own runner (once/offscreen.ts).
import { on } from '../shared/messages';
import { startFirebase } from '../shared/firebase';
import { createRunEnv } from '../run/env';
import { onceOffscreenHandlers } from '../once/offscreen';
import { offscreenHandlers } from './handlers';
import { installStorageShim } from './storage-bridge';

installStorageShim();
const firebase = startFirebase();
const env = firebase.then((h) => createRunEnv('offscreen', h.fb ? { fb: h.fb } : { reason: h.reason ?? 'Firebase is not initialized' }));
on('offscreen', offscreenHandlers(() => env));
on('offscreen', onceOffscreenHandlers(firebase));
