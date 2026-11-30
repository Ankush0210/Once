// Icon upload (card C9, LLD §14.2/§14.3). getIconUploadUrl hands the owner a short-lived PUT URL for
// `iconUploads/{uploadId}.png`; publishRecipe checks the upload (PNG, ≤ 256 KB) and moves it to
// `icons/{recipeId}.png`. Storage rules deny all client writes, so this is the only way in.
import { randomUUID } from 'node:crypto';
import { getStorage } from 'firebase-admin/storage';
import { onRequest } from 'firebase-functions/v2/https';
import { CALLABLES, ICON_MAX_BYTES, iconPath, type GetIconUploadUrlResponse } from '@once/store-client/types';
import { adminApp, db, FieldValue, isEmulator, REGION, Timestamp, type Firestore } from './lib/admin';
import { fail } from './lib/errors';
import { assertNotBanned, callable } from './lib/guards';

export const ICON_UPLOAD_TTL_MS = 15 * 60_000;
/** Uploads not attached within a day are refused (and can be swept by a lifecycle rule). */
const UPLOAD_MAX_AGE_MS = 24 * 3_600_000;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const uploadPath = (uploadId: string): string => `iconUploads/${uploadId}.png`;
const bucket = () => getStorage(adminApp()).bucket();

/** Why an uploaded file is not an acceptable icon, or undefined when it is. */
export function iconProblem(file: { size: number; contentType?: string }, head: Uint8Array): string | undefined {
  if (file.contentType !== 'image/png') return 'Icon must be uploaded as image/png.';
  if (file.size > ICON_MAX_BYTES) return 'Icon must be at most 256 KB.';
  if (!PNG_MAGIC.every((b, i) => head[i] === b)) return 'Icon must be a PNG file.';
  return undefined;
}

async function uploadUrl(uploadId: string, expiresAt: number, host: string | undefined): Promise<string> {
  if (isEmulator()) {
    // The Storage emulator can't sign URLs or take PUT uploads, so locally the URL points at the
    // emulator-only `localIconUpload` function below, which enforces the same type and size limits.
    return `http://${host ?? '127.0.0.1:5001'}/${process.env.GCLOUD_PROJECT ?? 'demo-once'}/${REGION}/localIconUpload?uploadId=${uploadId}`;
  }
  // [VERIFY] v4 signed PUT URL; the runtime service account needs iam.serviceAccounts.signBlob. Size is
  // not pinned in the URL (that would need an extra header from the client); checkIconUpload enforces it.
  const [url] = await bucket().file(uploadPath(uploadId)).getSignedUrl({
    version: 'v4', action: 'write', expires: expiresAt, contentType: 'image/png',
  });
  return url;
}

export const getIconUploadUrl = callable(
  { name: 'getIconUploadUrl', schema: CALLABLES.getIconUploadUrl.request, auth: 'google' },
  async ({ data, caller, raw }): Promise<GetIconUploadUrlResponse> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const listing = await store.collection('listings').doc(data.recipeId).get();
    if (listing.exists && listing.get('ownerUid') !== caller.uid) {
      fail('ID_TAKEN', `The id "${data.recipeId}" belongs to another creator.`);
    }
    const uploadId = randomUUID();
    const expiresAt = Date.now() + ICON_UPLOAD_TTL_MS;
    await store.collection('iconUploads').doc(uploadId).set({
      uid: caller.uid, recipeId: data.recipeId, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(expiresAt),
    });
    return {
      uploadId, url: await uploadUrl(uploadId, expiresAt, raw.rawRequest?.headers?.host), expiresAt,
      maxBytes: ICON_MAX_BYTES, contentType: 'image/png',
    };
  },
);

export interface IconUpload { uploadId: string; recipeId: string }

/** Called by publishRecipe before its transaction: the upload belongs to this caller and id, and is a PNG ≤ 256 KB. */
export async function checkIconUpload(store: Firestore, uploadId: string, uid: string, recipeId: string, now = Date.now()): Promise<IconUpload> {
  const doc = await store.collection('iconUploads').doc(uploadId).get();
  const created = (doc.get('createdAt') as Timestamp | undefined)?.toMillis() ?? 0;
  if (!doc.exists || doc.get('uid') !== uid || doc.get('recipeId') !== recipeId || now - created > UPLOAD_MAX_AGE_MS) {
    fail('INVALID_ARGUMENT', 'Unknown or expired icon upload. Upload the icon again.');
  }
  const file = bucket().file(uploadPath(uploadId));
  const [exists] = await file.exists();
  if (!exists) fail('INVALID_ARGUMENT', 'The icon was not uploaded. Upload it again.');
  const [meta] = await file.getMetadata();
  const [head] = await file.download({ start: 0, end: PNG_MAGIC.length - 1 });
  const problem = iconProblem({ size: Number(meta.size ?? 0), contentType: meta.contentType }, head);
  if (problem) fail('INVALID_ARGUMENT', problem);
  return { uploadId, recipeId };
}

/** Called by publishRecipe after its transaction: moves the checked upload to the public icon path. */
export async function attachIcon(store: Firestore, icon: IconUpload): Promise<void> {
  const file = bucket().file(uploadPath(icon.uploadId));
  await file.copy(bucket().file(iconPath(icon.recipeId)));
  await file.delete({ ignoreNotFound: true });
  await store.collection('iconUploads').doc(icon.uploadId).delete();
}

/** Emulator only (never deployed): stands in for the signed PUT URL. */
export const localIconUpload = isEmulator()
  ? onRequest({ region: REGION }, async (req, res) => {
      const uploadId = typeof req.query.uploadId === 'string' ? req.query.uploadId : '';
      const doc = uploadId ? await db().collection('iconUploads').doc(uploadId).get() : undefined;
      const expiresAt = (doc?.get('expiresAt') as Timestamp | undefined)?.toMillis() ?? 0;
      if (req.method !== 'PUT') {
        res.status(405).send('Use PUT.');
      } else if (!doc?.exists || expiresAt < Date.now()) {
        res.status(403).send('Unknown or expired upload URL.');
      } else if (req.get('content-type') !== 'image/png') {
        res.status(400).send('Content-Type must be image/png.');
      } else if (!req.rawBody || req.rawBody.length > ICON_MAX_BYTES) {
        res.status(413).send('Icon must be at most 256 KB.');
      } else {
        await bucket().file(uploadPath(uploadId)).save(req.rawBody, { contentType: 'image/png' });
        res.status(200).send('ok');
      }
    })
  : undefined;
