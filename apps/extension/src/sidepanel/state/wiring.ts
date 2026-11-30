// Real AppServices for the side panel. Firebase is started once in this context (LLD §11.6): with a real web
// config in .env.local it is the real project (cloud AI, App Check), and with VITE_USE_EMULATORS=1 Firestore,
// Auth, Functions and Storage still go to the local emulators. Without Firebase, the store is null with a reason.
import type { QuotaPurpose } from '@once/ai';
import { createBuilder } from '@once/builder';
import type { LocatorEngine, TabDriver } from '@once/runtime';
import type { OnceFirebase } from '@once/store-client';
import { ALLOW_LOCALHOST, MODE } from '../../shared/env';
import { send } from '../../shared/messages';
import { local } from '../../shared/storage';
import { createDialogHost, type ConsentAsk, type DialogHost } from './dialogs';
import { bindStore, messageRunStarter, type AppServices, type BoundConfigurer, type RunStarter } from './services';
import type { Driver } from './studio-test-runner';
import type { StudioServices } from './studio-test-services';
import { createStudioServices } from './studio-test-wiring';
import { createToaster } from './toasts';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface AppWiringOpts {
  fb?: OnceFirebase;
  /** Why `fb` is missing. */
  fbReason?: string;
  /** Overrides: B7 run starter, D4 configurer, B5/B6 tab drivers and A14 locator engine as they land. */
  runs?: RunStarter;
  configurer?: BoundConfigurer;
  heal?: AppServices['heal'];
  tabs?: (driver: Driver) => Promise<TabDriver | null>;
  locate?: LocatorEngine;
  studio?: StudioServices;
  dialogs?: DialogHost;
}

// Consent purposes map to quota purposes (LLD §14.6). Setup and heal are counted per install; one install per recipe.
const QUOTA_OF = { run: 'run', configure: 'setup', relocate: 'setup', heal: 'heal' } as const satisfies Record<ConsentAsk['purpose'], QuotaPurpose>;

export async function createAppServices(o: AppWiringOpts = {}): Promise<AppServices> {
  const dialogs = o.dialogs ?? createDialogHost();
  const toasts = createToaster();

  let studio: StudioServices | null = o.studio ?? null;
  let studioReason: string | undefined;
  if (!studio) {
    try {
      studio = await createStudioServices({ ...(o.fb ? { fb: o.fb } : {}), ...(o.tabs ? { tabs: o.tabs } : {}), ...(o.locate ? { locate: o.locate } : {}) });
    } catch (e) {
      studioReason = `Studio could not start: ${message(e)}`;
    }
  }

  const builder = studio
    ? createBuilder({
      cloud: studio.builderClient, quota: studio.quota, consent: (r) => dialogs.buildConsent(r),
      commitWords: studio.policy().commitWords, validate: { allowLocalhost: ALLOW_LOCALHOST },
    })
    : null;

  const quotaFor: AppServices['quotaFor'] = async (ask) => {
    if (!studio) return undefined;
    const q = studio.policy().quotas;
    const purpose = QUOTA_OF[ask.purpose];
    const limit = { run: q.userDailyCloud, setup: q.setupPerInstall, heal: q.healPerInstallWeek }[purpose];
    const left = await studio.quota.remaining(purpose, purpose === 'run' ? {} : { installId: ask.recipeId });
    return { used: Math.max(0, limit - left), limit };
  };

  return {
    store: o.fb ? bindStore(o.fb) : null,
    ...(o.fb ? {} : { storeReason: o.fbReason ?? 'Not connected to the store in this context.' }),
    runs: o.runs ?? messageRunStarter(),
    builder,
    ...(builder ? {} : { builderReason: studioReason ?? 'The builder is unavailable.' }),
    configurer: o.configurer ?? null,
    ...(o.heal ? { heal: o.heal } : {}),
    ...(o.configurer ? {} : { configurerReason: 'Automatic setup is not available in this build yet; steps use on-device AI each run.' }),
    studio,
    ...(studioReason ? { studioReason } : {}),
    dialogs,
    toasts,
    quotaFor,
    recipeTitle: async (id) => (await local.get('installed'))?.[id]?.recipe.title
      ?? Object.values((await local.get('drafts')) ?? {}).find((d) => d.recipe.id === id)?.recipe.title,
    ...(studio?.screens ? { screens: studio.screens } : {}),
    ping: () => send('sw', { t: 'PING', relay: 'offscreen' }),
    devPages: MODE !== 'production',
  };
}
