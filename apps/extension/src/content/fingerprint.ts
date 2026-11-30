// fingerprintOf(cid): the element an L1/L2 pick chose from the last outline, as a handle with its
// fingerprint and a fresh stable locator (LLD §7.1, §7.3).
import { fingerprintOf as fingerprint } from '@once/runtime/act/fingerprint';
import { makeLocator } from '@once/runtime/act/make-locator';
import type { ElementHandle } from '@once/runtime/context';
import { err, ok, onceError, type Fingerprint, type Locator, type Result } from '@once/spec';
import type { Handles } from './handles';

export interface Picked { handle: ElementHandle; fingerprint: Fingerprint; locator: Locator }

export function fingerprintOfCid(cid: string, handles: Handles): Result<Picked> {
  const el = handles.candidate(cid);
  if (!el) return err(onceError('TARGET_NOT_FOUND', `candidate ${cid} is not on the page (take a new outline)`));
  const fp = fingerprint(el);
  return ok({ handle: { id: handles.id(el), fingerprint: fp }, fingerprint: fp, locator: makeLocator(el) });
}
