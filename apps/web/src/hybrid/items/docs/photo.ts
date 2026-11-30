// A photo the person picks, made ready for a model: checked by its bytes (not its name), shrunk on this device and
// re-encoded as JPEG. Re-encoding also drops the file's metadata (location, camera), so only the pixels are read.
// The result lives in memory for this session only; nothing here writes it anywhere.
import type { ImageRef } from '@once/spec';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Long edge after shrinking: small print on a receipt stays readable, the image stays small. */
export const MAX_EDGE = 1280;
const MAX_SENT_BYTES = 2 * 1024 * 1024;
const QUALITY = 0.85;

export type Shrink = (file: Blob, maxEdge: number) => Promise<{ blob: Blob; width: number; height: number }>;
export type Photo =
  | { ok: true; image: ImageRef; url: string; note: string; width: number; height: number }
  | { ok: false; error: string };

export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);
async function sniff(file: Blob): Promise<'jpeg' | 'png' | null> {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

/** Decodes in the browser and draws onto a white canvas (a transparent PNG would turn black as JPEG). */
export const browserShrink: Shrink = async (file, maxEdge) => {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('could not encode');
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
};

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function preparePhoto(file: File, shrink: Shrink = browserShrink): Promise<Photo> {
  if (file.size === 0) return { ok: false, error: 'That file is empty.' };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: `That photo is ${(file.size / 1048576).toFixed(1)} MB. The limit is 10 MB.` };
  if (!await sniff(file)) return { ok: false, error: 'Choose a JPEG or PNG photo. Other formats (for example HEIC) can be saved as JPEG first.' };
  let out;
  try {
    out = await shrink(file, MAX_EDGE);
  } catch {
    return { ok: false, error: 'This photo could not be opened. Try another one.' };
  }
  if (out.blob.size > MAX_SENT_BYTES) return { ok: false, error: 'This photo is still too large after shrinking. Try a smaller one.' };
  const data = await base64(out.blob);
  return {
    ok: true, image: { mime: 'image/jpeg', data }, url: `data:image/jpeg;base64,${data}`, width: out.width, height: out.height,
    note: `JPEG ${out.width}×${out.height}, ${Math.max(1, Math.round(out.blob.size / 1024))} KB`,
  };
}
