import { describe, expect, it } from 'vitest';
import { buildFlags, DEV_HOSTS, manifest } from '../manifest.config';
import { cloudConfigStatus } from '../src/shared/env';
import { storeOrigins } from '../src/sw/external';
import { DEV_EXTENSION_KEY } from '../dev-key';

describe('build flags', () => {
  it('turns test flags on in test builds', () => {
    expect(buildFlags('test', {})).toEqual({ VITE_FAKE_AI: '1', VITE_ALLOW_LOCALHOST: '1' });
  });

  it('forces them off in release builds, whatever the env says', () => {
    expect(buildFlags('production', { VITE_FAKE_AI: '1', VITE_ALLOW_LOCALHOST: '1' })).toEqual({ VITE_FAKE_AI: '', VITE_ALLOW_LOCALHOST: '' });
  });

  it('allows localhost in development and takes fake AI from the env', () => {
    expect(buildFlags('development', {})).toEqual({ VITE_FAKE_AI: '', VITE_ALLOW_LOCALHOST: '1' });
    expect(buildFlags('development', { VITE_FAKE_AI: '1' }).VITE_FAKE_AI).toBe('1');
  });
});

describe('manifest', () => {
  it('matches LLD §11.1 in production', () => {
    const m = manifest('production', {});
    expect(m).toMatchObject({
      manifest_version: 3, name: 'Once', minimum_chrome_version: '139',
      side_panel: { default_path: 'once.html' },
      background: { service_worker: 'sw.js', type: 'module' },
      optional_permissions: ['tabs', 'downloads', 'clipboardWrite'],
      optional_host_permissions: ['https://*/*'],
      content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
    });
    expect(m.permissions).toEqual(['storage', 'unlimitedStorage', 'sidePanel', 'alarms', 'offscreen', 'notifications', 'activeTab', 'scripting', 'identity', 'debugger']);
    expect(m.optional_permissions).not.toContain('debugger'); // Chrome refuses it as optional
    expect(m.host_permissions).toBeUndefined();
    expect(JSON.stringify(m)).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(m.oauth2).toBeUndefined();
    expect(m.key).toBeUndefined(); // the fixed dev key never ships
  });

  it('dev builds carry the fixed public key so the local Once page knows the id', () => {
    expect(manifest('development', {}).key).toBe(DEV_EXTENSION_KEY);
    expect(manifest('test', {}).key).toBeUndefined();
  });

  it.each(['development', 'test'])('grants the local demo hosts in %s builds', (mode) => {
    const m = manifest(mode, {});
    expect(m.host_permissions).toEqual(DEV_HOSTS);
    expect(DEV_HOSTS).toContain('http://localhost:5174/*');
    expect(DEV_HOSTS.some((h) => h.startsWith('http://127.0.0.1'))).toBe(true);
  });

  it('lets the web store message the extension from the same origins sw/external.ts accepts', () => {
    expect(manifest('production', {}).externally_connectable).toBeUndefined();
    expect(manifest('production', { VITE_FIREBASE_PROJECT_ID: 'demo-once' }).externally_connectable).toBeUndefined();
    expect(manifest('production', { VITE_FIREBASE_PROJECT_ID: 'once-prod' }).externally_connectable?.matches)
      .toEqual(storeOrigins('once-prod', false).map((o) => `${o}/*`));
    expect(manifest('development', { VITE_FIREBASE_PROJECT_ID: 'once-prod' }).externally_connectable?.matches)
      .toEqual(storeOrigins('once-prod', true).map((o) => `${o}/*`));
    expect(manifest('test', {}).externally_connectable?.matches).toContain('http://localhost:5173/*');
  });

  it('adds oauth2 only when a client id is configured', () => {
    expect(manifest('production', { VITE_OAUTH_CLIENT_ID: 'abc.apps.googleusercontent.com' }).oauth2?.client_id).toBe('abc.apps.googleusercontent.com');
  });
});

describe('cloud config detection', () => {
  it('reports cloud unavailable for the local demo project', () => {
    expect(cloudConfigStatus({ apiKey: '', projectId: 'demo-once' })).toEqual({ ok: false, reason: expect.stringMatching(/API key/) });
    expect(cloudConfigStatus({ apiKey: 'k', projectId: 'demo-once' })).toEqual({ ok: false, reason: expect.stringMatching(/demo-/) });
  });

  it('accepts a real config', () => {
    expect(cloudConfigStatus({ apiKey: 'AIza-real', projectId: 'once-prod' })).toEqual({ ok: true });
  });
});
