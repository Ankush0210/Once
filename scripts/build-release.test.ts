import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { debugTokens, findMarkers } from './build-release';

const TOKEN = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';   // invented
const file = (name: string, text: string) => ({ name, data: Buffer.from(text) });

describe('release scan', () => {
  it('finds the App Check debug token by value, without printing it', () => {
    const found = findMarkers([file('assets/main.js', `self.X="${TOKEN}"`), file('ok.js', 'nothing')], [TOKEN]);
    expect(found).toEqual(['assets/main.js: the App Check debug token']);
    expect(found.join()).not.toContain(TOKEN);
  });

  it('reads the token from the environment and .env.local, ignoring blanks and comments', () => {
    const root = mkdtempSync(join(tmpdir(), 'once-release-'));
    writeFileSync(join(root, '.env.local'), `VITE_FIREBASE_PROJECT_ID=demo-once\nVITE_APPCHECK_DEBUG=${TOKEN} # dev only\n`);
    expect(debugTokens(root, {})).toEqual([TOKEN]);
    expect(debugTokens(root, { VITE_APPCHECK_DEBUG: 'other-token-value-123456' })).toEqual(['other-token-value-123456', TOKEN]);
    expect(debugTokens(mkdtempSync(join(tmpdir(), 'once-release-')), { VITE_APPCHECK_DEBUG: '' })).toEqual([]);
  });
});
