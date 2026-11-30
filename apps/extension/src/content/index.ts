// Content script entry, injected on demand into run tabs (chrome.scripting, by the service worker).
// Built as a self-contained IIFE: everything is bundled, nothing is imported at runtime.
// Answers content calls from the extension; recorded events go to the side panel as REC_EVENT.
import { emit, onContentCall } from '../shared/messages';
import { createContent } from './dispatch';

const g = globalThis as { __onceContent?: boolean };
if (!g.__onceContent) {                              // injecting twice must not register twice
  g.__onceContent = true;
  const content = createContent(document, {
    emitRecorded: (event) => emit('panel', { t: 'REC_EVENT', event }),
    onRecorderStop: () => emit('panel', { t: 'REC_STOPPED' }),
  });
  onContentCall((call) => content.handle(call));
}
