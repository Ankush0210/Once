// Expected start-up conditions (offline, emulators not running) are logged as info, because Chrome lists every
// console.warn/error from an extension context on chrome://extensions. Real faults keep warn/error.
import { registerVersion } from 'firebase/app';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toStoreError } from '@once/store-client';
import { firebaseLogMethod, logStoreFailure, routeFirebaseLogs, unreachable } from '../src/shared/log';

afterEach(() => { vi.restoreAllMocks(); });

// What the SDKs throw, as the store client maps them.
const authOffline = toStoreError({ code: 'auth/network-request-failed', message: 'Firebase: Error (auth/network-request-failed).' });
// @firebase/functions builds the message as `${description} [${httpStatus}]`; a failed fetch has status 0.
const fnOffline = toStoreError({ code: 'functions/internal', message: 'internal [0]' });
const fnServer500 = toStoreError({ code: 'functions/internal', message: 'internal [500]' });
const fnUnavailable = toStoreError({ code: 'functions/unavailable', message: 'unavailable' });
const authDisabled = toStoreError({ code: 'auth/operation-not-allowed', message: 'Firebase: Error (auth/operation-not-allowed).' });
const fnCrash = toStoreError({ code: 'functions/internal', message: 'reportRun crashed: bad counter' });
const fnRejected = toStoreError({ code: 'functions/invalid-argument', message: 'levels must be counts' });

describe('unreachable', () => {
  it('is true for no auth server, a failed callable fetch and unavailable', () => {
    expect(unreachable(authOffline)).toBe(true);
    expect(unreachable(fnOffline)).toBe(true);
    expect(unreachable(fnUnavailable)).toBe(true);
  });

  it('is false for real faults', () => {
    expect(unreachable(authDisabled)).toBe(false);
    expect(unreachable(fnCrash)).toBe(false);
    expect(unreachable(fnServer500)).toBe(false);
    expect(unreachable(fnRejected)).toBe(false);
  });
});

describe('logStoreFailure', () => {
  it('logs the auth emulator being down as info, never warn or error', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    logStoreFailure('anonymous sign-in failed', authOffline);
    logStoreFailure('run receipt not sent', fnOffline);
    expect(info).toHaveBeenCalledTimes(2);
    expect(info.mock.calls[0]![0]).toMatch(/anonymous sign-in failed: the store is not reachable/);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('keeps real faults as warnings, with the message', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logStoreFailure('anonymous sign-in failed', authDisabled);
    logStoreFailure('run receipt not sent', fnRejected);
    expect(warn.mock.calls.map((c) => c[0])).toEqual([
      '[once] anonymous sign-in failed: Firebase: Error (auth/operation-not-allowed).',
      '[once] run receipt not sent: levels must be counts',
    ]);
    expect(info).not.toHaveBeenCalled();
  });
});

describe('Firebase SDK logs', () => {
  it("Firestore's offline retries become info; other SDK warnings and errors keep their level", () => {
    expect(firebaseLogMethod('error', 'Firestore (12.19.0): Could not reach Cloud Firestore backend. Connection failed 1 times.')).toBe('info');
    expect(firebaseLogMethod('warn', "Firestore (12.19.0): WebChannelConnection RPC 'Listen' stream 0x1 transport errored.")).toBe('info');
    expect(firebaseLogMethod('info', 'App Check debug token: ...')).toBe('info');
    expect(firebaseLogMethod('warn', 'Unable to obtain a valid App Check token: denied')).toBe('warn');
    expect(firebaseLogMethod('error', 'Firestore (12.19.0): INTERNAL ASSERTION FAILED')).toBe('error');
  });

  it('replaces the default console output: one line per SDK log, at the routed level', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routeFirebaseLogs();
    registerVersion('bad name', '1');                // @firebase/app logs a warning for this
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual(['@firebase/app:', expect.stringMatching(/Unable to register library "bad name"/)]);
  });
});
