import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';

export const PROJECT_ID = 'demo-once';

const repoFile = (name: string) => readFileSync(fileURLToPath(new URL(`../../${name}`, import.meta.url)), 'utf8');

// Ports match firebase.json; `pnpm test:rules` starts these emulators.
export function createEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: repoFile('firestore.rules'), host: '127.0.0.1', port: 8080 },
    storage: { rules: repoFile('storage.rules'), host: '127.0.0.1', port: 9199 },
  });
}
