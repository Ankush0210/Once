import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// LLD §14.5: every key, type and default. Values in the template are strings (RC template format).
const EXPECTED: Record<string, { type: 'BOOLEAN' | 'STRING' | 'NUMBER' | 'JSON'; value: unknown }> = {
  cloud_enabled: { type: 'BOOLEAN', value: true },
  cloud_model: { type: 'STRING', value: 'gemini-3.5-flash-lite' },
  builder_model: { type: 'STRING', value: 'gemini-3.5-flash' },
  device_token_limit: { type: 'NUMBER', value: 8000 },
  device_input_chars: { type: 'NUMBER', value: 12000 },
  device_languages: { type: 'JSON', value: ['en', 'ja', 'es', 'de', 'fr'] },
  min_schedule_minutes: { type: 'NUMBER', value: 15 },
  heal_after_failures: { type: 'NUMBER', value: 1 },
  approval_ttl_hours: { type: 'NUMBER', value: 12 },
  quota_user_daily_cloud: { type: 'NUMBER', value: 20 },
  quota_setup_per_install: { type: 'NUMBER', value: 3 },
  quota_heal_per_install_week: { type: 'NUMBER', value: 3 },
  quota_creator_daily_build: { type: 'NUMBER', value: 300 },
  quota_trusted_creator_daily_build: { type: 'NUMBER', value: 1000 },
  publish_min_pass_rate: { type: 'NUMBER', value: 0.6 },
  seller_min_verified_runs: { type: 'NUMBER', value: 5 },
  kill_switch_recipes: { type: 'JSON', value: [] },
  featured_recipes: {
    type: 'JSON',
    value: ['shop-reorder', 'price-stock-alert', 'page-watcher', 'bill-to-calendar', 'mail-to-ticket', 'polite-reply'],
  },
  commit_words: {
    type: 'JSON',
    value: ['buy', 'pay', 'purchase', 'order', 'place order', 'checkout', 'send', 'submit', 'post', 'publish',
      'delete', 'remove', 'transfer', 'confirm', 'book', 'subscribe', 'unsubscribe', 'sign', 'cancel'],
  },
};

type Template = { parameters: Record<string, { defaultValue: { value: string }; valueType: string }> };

const template: Template = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../remoteconfig.template.json', import.meta.url)), 'utf8'),
);

function parse(type: string, raw: string): unknown {
  if (type === 'BOOLEAN') return raw === 'true';
  if (type === 'NUMBER') return Number(raw);
  if (type === 'JSON') return JSON.parse(raw);
  return raw;
}

describe('remoteconfig.template.json', () => {
  it('has exactly the LLD §14.5 keys', () => {
    expect(Object.keys(template.parameters).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(Object.entries(EXPECTED))('%s has the LLD type and default', (key, { type, value }) => {
    const p = template.parameters[key]!;
    expect(p.valueType).toBe(type);
    expect(typeof p.defaultValue.value).toBe('string');
    expect(parse(type, p.defaultValue.value)).toEqual(value);
  });
});
