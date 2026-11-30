// Test doubles (TESTING §4): import from '@once/runtime/testing'. Test-only (the snapshots use node:fs).
export * from './testing/fake-host';
export * from './testing/fake-tab-driver';
export * from './testing/dom-snapshots/index';
export { memoryRunStateStore } from './run-state';
