// Whether this load should use the DEV-ONLY fixture (hybrid.html?fixture=1). Production builds pass dev=false, so
// the fixture is never used there; main.tsx also guards the import with import.meta.env.DEV so it is not bundled.
export function fixtureRequested(dev: boolean, search: string): boolean {
  if (!dev) return false;
  return new URLSearchParams(search).get('fixture') === '1';
}
