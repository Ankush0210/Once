// Gemini Nano's status and download through Chrome's Prompt API (the part the Once app reads). The model itself is
// called only through FirebaseAIClient (packages/ai); this only asks Chrome whether it is there.
import type { AIClient } from '@once/ai';
import type { AppDeps, NanoStatus } from '../app-deps';

interface LanguageModelApi {
  availability(o?: object): Promise<string>;
  create(o?: object): Promise<{ destroy?: () => void }>;
}
/** Sessions must declare their languages. */
export const LM_OPTS = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const languageModel = () => (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;

export function nanoControls(device: AIClient): AppDeps['nano'] {
  return {
    async status(): Promise<NanoStatus> {
      const lm = languageModel();
      if (!lm) return { state: 'unavailable', reason: 'This browser has no Prompt API. Use desktop Chrome 139 or newer with the Prompt API flag on.' };
      try {
        const s = await lm.availability(LM_OPTS);
        if (s === 'downloadable' || s === 'downloading') return { state: s };
        if (s !== 'available') return { state: 'unavailable', reason: 'Chrome says this device cannot run Gemini Nano.' };
        // The model can be present while Firebase still can't use it (e.g. no apiKey); FirebaseAIClient says why.
        return await device.available() ? { state: 'available' } : { state: 'unavailable', reason: device.reason ?? 'unknown' };
      } catch (e) {
        return { state: 'unavailable', reason: e instanceof Error ? e.message : String(e) };
      }
    },
    async prepare(onProgress) {
      const lm = languageModel();
      if (!lm) throw new Error('no Prompt API in this browser');
      const session = await lm.create({
        ...LM_OPTS,
        monitor(m: EventTarget) {
          m.addEventListener('downloadprogress', (e) => onProgress((e as Event & { loaded?: number }).loaded ?? 0));
        },
      });
      session.destroy?.();
    },
  };
}
