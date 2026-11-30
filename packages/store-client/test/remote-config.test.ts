import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const rcMock = vi.hoisted(() => {
  const rc = { settings: { minimumFetchIntervalMillis: 0 }, defaultConfig: {} as Record<string, unknown> };
  return {
    rc,
    getRemoteConfig: vi.fn(() => rc),
    fetchAndActivate: vi.fn(async () => true),
    getAll: vi.fn((): Record<string, { asString(): string }> => ({})),
  };
});
vi.mock('firebase/remote-config', () => rcMock);

const { loadRemoteConfig, parseRemoteConfig, REMOTE_DEFAULTS, REMOTE_DEFAULT_STRINGS, RemoteConfigSchema } = await import('../src/remote-config');

const value = (s: string) => ({ asString: () => s });

beforeEach(() => vi.clearAllMocks());

describe('defaults', () => {
  it('match the LLD §14.5 table', () => {
    expect(REMOTE_DEFAULTS).toMatchObject({
      cloud_enabled: true, device_token_limit: 8000, device_input_chars: 12000, device_languages: ['en', 'ja', 'es', 'de', 'fr'],
      min_schedule_minutes: 15, heal_after_failures: 1, approval_ttl_hours: 12, quota_user_daily_cloud: 20,
      quota_setup_per_install: 3, quota_heal_per_install_week: 3, quota_creator_daily_build: 300,
      quota_trusted_creator_daily_build: 1000, publish_min_pass_rate: 0.6, seller_min_verified_runs: 5, kill_switch_recipes: [],
      featured_recipes: ['shop-reorder', 'price-stock-alert', 'page-watcher', 'bill-to-calendar', 'mail-to-ticket', 'polite-reply'],
    });
    expect(REMOTE_DEFAULTS.cloud_model).toBe('gemini-3.5-flash-lite');
    expect(REMOTE_DEFAULTS.builder_model).toBe('gemini-3.5-flash');
    expect(REMOTE_DEFAULTS.commit_words).toContain('place order');
  });

  it('cover every template key and nothing else', () => {
    const template = JSON.parse(readFileSync(new URL('../../../remoteconfig.template.json', import.meta.url), 'utf8'));
    expect(Object.keys(RemoteConfigSchema.shape).sort()).toEqual(Object.keys(template.parameters).sort());
    expect(Object.keys(REMOTE_DEFAULT_STRINGS).sort()).toEqual(Object.keys(template.parameters).sort());
  });
});

describe('parseRemoteConfig', () => {
  it('decodes typed values', () => {
    const v = parseRemoteConfig({ cloud_enabled: 'false', device_token_limit: '4000', kill_switch_recipes: '["shop-reorder"]', cloud_model: 'm2' });
    expect(v).toMatchObject({ cloud_enabled: false, device_token_limit: 4000, kill_switch_recipes: ['shop-reorder'], cloud_model: 'm2', quota_user_daily_cloud: 20 });
  });

  it('falls back per key on bad values', () => {
    const v = parseRemoteConfig({ cloud_enabled: 'yes', device_token_limit: 'lots', kill_switch_recipes: '{oops', publish_min_pass_rate: '3', cloud_model: '' });
    expect(v).toEqual(REMOTE_DEFAULTS);
  });
});

describe('loadRemoteConfig', () => {
  it('local config: defaults, no SDK call', async () => {
    const r = await loadRemoteConfig({ app: {} as never, local: true });
    expect(r).toMatchObject({ values: REMOTE_DEFAULTS, source: 'defaults' });
    expect(r.reason).toMatch(/local/);
    expect(rcMock.getRemoteConfig).not.toHaveBeenCalled();
  });

  it('real config: 1 h interval, template defaults, fetched values', async () => {
    rcMock.getAll.mockReturnValueOnce({ cloud_enabled: value('false'), featured_recipes: value('["page-watcher"]') });
    const r = await loadRemoteConfig({ app: {} as never, local: false });
    expect(rcMock.rc.settings.minimumFetchIntervalMillis).toBe(3_600_000);
    expect(rcMock.rc.defaultConfig).toEqual(REMOTE_DEFAULT_STRINGS);
    expect(r.source).toBe('remote');
    expect(r.values).toMatchObject({ cloud_enabled: false, featured_recipes: ['page-watcher'], min_schedule_minutes: 15 });
  });

  it('fetch failure: defaults with a reason', async () => {
    rcMock.fetchAndActivate.mockRejectedValueOnce(new Error('offline'));
    const r = await loadRemoteConfig({ app: {} as never, local: false });
    expect(r).toMatchObject({ values: REMOTE_DEFAULTS, source: 'defaults' });
    expect(r.reason).toMatch(/offline/);
  });
});
