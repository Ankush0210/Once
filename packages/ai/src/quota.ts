// Client-side cloud quotas (LLD §14.6). Honest limit: these are client-side; the server side is App Check,
// auth and the AI Logic per-user rate limit [VERIFY console setting].

export const QUOTA_PURPOSES = ['run', 'setup', 'heal', 'build'] as const;
export type QuotaPurpose = (typeof QUOTA_PURPOSES)[number];

export interface QuotaLimits {
  userDailyCloud: number;            // run, per user per day
  setupPerInstall: number;           // setup, per install
  healPerInstallWeek: number;        // heal, per install per ISO week
  creatorDailyBuild: number;         // build, per creator per day
  trustedCreatorDailyBuild: number;
}

/** `installId` is required for setup and heal; `trusted` selects the trusted creator build limit. */
export interface QuotaScope { installId?: string; trusted?: boolean }

/** `allow` is checked before consent; `spend` is called after a successful send. */
export interface QuotaStore {
  allow(purpose: QuotaPurpose, scope?: QuotaScope): Promise<boolean>;
  spend(purpose: QuotaPurpose, scope?: QuotaScope): Promise<void>;
  remaining(purpose: QuotaPurpose, scope?: QuotaScope): Promise<number>;
}

/** Storage key `quota` (LLD §11.4). `day` is the local date, `week` the ISO week. */
export interface QuotaState {
  day: string;
  run: number;
  setup: Record<string, number>;
  heal: Record<string, { week: string; n: number }>;
  build: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const localDay = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** ISO 8601 week of the local date, e.g. "2026-W48". */
export function isoWeek(t: number): string {
  const d = new Date(t);
  const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dow);    // the week's Thursday decides its year
  const jan1 = Date.UTC(day.getUTCFullYear(), 0, 1);
  return `${day.getUTCFullYear()}-W${pad(Math.ceil(((day.getTime() - jan1) / 86_400_000 + 1) / 7))}`;
}

export interface QuotaStoreOpts {
  limits: () => QuotaLimits;
  now?: () => number;
  /** Persistence (chrome.storage in the extension). Defaults to memory. */
  load?: () => Promise<QuotaState | undefined>;
  save?: (s: QuotaState) => Promise<void>;
}

/** QuotaStore over any storage; with no load/save it is the in-memory store used in tests. */
export function createQuotaStore({ limits, now = Date.now, load, save }: QuotaStoreOpts): QuotaStore {
  let mem: QuotaState | undefined;
  const read = load ?? (async () => mem);
  const write = save ?? (async (s: QuotaState) => { mem = s; });
  // Serialize read-modify-write so concurrent spends are not lost.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const p = chain.then(f, f);
    chain = p.catch(() => undefined);
    return p;
  };

  async function current(): Promise<QuotaState> {
    const s = await read();
    const day = localDay(now());
    if (!s) return { day, run: 0, setup: {}, heal: {}, build: 0 };
    return s.day === day ? { ...s } : { ...s, day, run: 0, build: 0 };   // daily counters reset at local midnight
  }

  function left(s: QuotaState, purpose: QuotaPurpose, scope: QuotaScope = {}): number {
    const l = limits();
    const id = scope.installId ?? '';
    switch (purpose) {
      case 'run': return l.userDailyCloud - s.run;
      case 'setup': return l.setupPerInstall - (s.setup[id] ?? 0);
      case 'heal': {
        const h = s.heal[id];
        return l.healPerInstallWeek - (h && h.week === isoWeek(now()) ? h.n : 0);
      }
      case 'build': return (scope.trusted ? l.trustedCreatorDailyBuild : l.creatorDailyBuild) - s.build;
    }
  }

  return {
    remaining: (purpose, scope) => serial(async () => Math.max(0, left(await current(), purpose, scope))),
    allow: (purpose, scope) => serial(async () => left(await current(), purpose, scope) > 0),
    spend: (purpose, scope = {}) => serial(async () => {
      const s = await current();
      const id = scope.installId ?? '';
      if (purpose === 'run') s.run++;
      else if (purpose === 'build') s.build++;
      else if (purpose === 'setup') s.setup = { ...s.setup, [id]: (s.setup[id] ?? 0) + 1 };
      else {
        const week = isoWeek(now());
        const h = s.heal[id];
        s.heal = { ...s.heal, [id]: { week, n: h && h.week === week ? h.n + 1 : 1 } };
      }
      await write(s);
    }),
  };
}
