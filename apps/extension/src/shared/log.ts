// Chrome lists every console.warn/error from an extension context on chrome://extensions as an extension error.
// Being offline, or running without the local emulators, is expected, so those failures are logged as info;
// everything else keeps its level so real faults still show up there.
import { onLog, setLogLevel } from 'firebase/app';
import type { StoreError } from '@once/store-client';

/** The store backend (auth, callables) could not be reached: offline, or the emulators are not running. */
export function unreachable(e: StoreError): boolean {
  const authCode = (e.detail as { authCode?: unknown } | undefined)?.authCode;
  // The functions SDK reports a failed fetch as HTTP status 0: code `internal`, message "internal [0]".
  return e.code === 'UNAVAILABLE' || authCode === 'auth/network-request-failed' || (e.code === 'INTERNAL' && /^internal \[0\]$/.test(e.message));
}

export function logStoreFailure(what: string, e: StoreError): void {
  if (unreachable(e)) console.info(`[once] ${what}: the store is not reachable (offline, or the emulators are not running)`);
  else console.warn(`[once] ${what}: ${e.message}`);
}

// What Firestore logs while it retries a backend it cannot reach.
const FIRESTORE_OFFLINE = /Could not reach Cloud Firestore backend|transport errored/;

export const firebaseLogMethod = (level: string, message: string): 'info' | 'warn' | 'error' =>
  level === 'info' || FIRESTORE_OFFLINE.test(message) ? 'info' : level === 'error' ? 'error' : 'warn';

/** Re-emits the Firebase SDKs' logs (info and above) at their own level, except Firestore's offline retries. */
export function routeFirebaseLogs(): void {
  setLogLevel('silent');                             // turns off the SDKs' own console output; re-emitted below
  onLog(({ level, message, type, args }) => console[firebaseLogMethod(level, message)](`${type}:`, ...args), { level: 'info' });
}
