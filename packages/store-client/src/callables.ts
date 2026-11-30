// Callable functions (LLD §14.3). Requests are validated here before sending (same schemas the server
// parses) and responses are validated on return.
import { httpsCallable } from 'firebase/functions';
import { err, ok, type Result } from '@once/spec';
import { storeError, toStoreError } from './errors';
import type { OnceFirebase } from './firebase';
import {
  CALLABLES, ICON_MAX_BYTES,
  type AdminActionRequest, type CallableName, type CallableRequest, type CallableResponse, type CreateTestOrderRequest,
  type DemoControlRequest, type DemoStoreRequest, type GetIconUploadUrlRequest, type GetIconUploadUrlResponse, type PublishRecipeRequest,
  type RecordInstallRequest, type ReplyReviewRequest, type ReportListingRequest, type ReportRunRequest, type StoreError,
  type SubmitReviewRequest,
} from './types';

type FnCtx = Pick<OnceFirebase, 'functions'>;
type R<T> = Promise<Result<T, StoreError>>;

export async function callFunction<N extends CallableName>(fb: FnCtx, name: N, data: CallableRequest<N>): R<CallableResponse<N>> {
  const { request, response } = CALLABLES[name];
  const req = request.safeParse(data);
  if (!req.success) return err(storeError('INVALID_ARGUMENT', `Invalid ${name} request: ${req.error.issues[0]?.message ?? ''}`, req.error.issues));
  try {
    const res = await httpsCallable(fb.functions, name)(req.data);
    const out = response.safeParse(res.data);
    if (!out.success) return err(storeError('INTERNAL', `Unexpected ${name} response`, out.error.issues));
    return ok(out.data as CallableResponse<N>);
  } catch (e) {
    return err(toStoreError(e));
  }
}

export const publishRecipe = (fb: FnCtx, req: PublishRecipeRequest) => callFunction(fb, 'publishRecipe', req);
export const recordInstall = (fb: FnCtx, req: RecordInstallRequest) => callFunction(fb, 'recordInstall', req);
/** Run receipt: counts only, never content. */
export const reportRun = (fb: FnCtx, req: ReportRunRequest) => callFunction(fb, 'reportRun', req);
export const submitReview = (fb: FnCtx, req: SubmitReviewRequest) => callFunction(fb, 'submitReview', req);
export const replyReview = (fb: FnCtx, req: ReplyReviewRequest) => callFunction(fb, 'replyReview', req);
export const createTestOrder = (fb: FnCtx, req: CreateTestOrderRequest) => callFunction(fb, 'createTestOrder', req);
export const reportListing = (fb: FnCtx, req: ReportListingRequest) => callFunction(fb, 'reportListing', req);
export const adminAction = (fb: FnCtx, req: AdminActionRequest) => callFunction(fb, 'adminAction', req);
export const getIconUploadUrl = (fb: FnCtx, req: GetIconUploadUrlRequest) => callFunction(fb, 'getIconUploadUrl', req);
export const demoControl = (fb: FnCtx, req: DemoControlRequest) => callFunction(fb, 'demoControl', req);
/** Local emulators only: see DemoStoreRequestSchema. */
export const demoStore = (fb: FnCtx, req: DemoStoreRequest) => callFunction(fb, 'demoStore', req);

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PUTs a PNG to the signed URL from getIconUploadUrl; pass the returned uploadId to publishRecipe. */
export async function uploadIcon(upload: GetIconUploadUrlResponse, png: Blob, fetchFn: typeof fetch = fetch): R<string> {
  if (png.size > Math.min(upload.maxBytes, ICON_MAX_BYTES)) return err(storeError('INVALID_ARGUMENT', 'Icon must be at most 256 KB.'));
  const head = new Uint8Array(await png.slice(0, 8).arrayBuffer());
  if (!PNG_MAGIC.every((b, i) => head[i] === b)) return err(storeError('INVALID_ARGUMENT', 'Icon must be a PNG.'));
  try {
    const res = await fetchFn(upload.url, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
    if (!res.ok) return err(storeError(res.status === 403 ? 'PERMISSION_DENIED' : 'UNAVAILABLE', `Icon upload failed (${res.status})`));
    return ok(upload.uploadId);
  } catch (e) {
    return err(storeError('UNAVAILABLE', `Icon upload failed: ${(e as Error)?.message ?? e}`));
  }
}
