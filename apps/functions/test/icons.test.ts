// Card C9: the icon checks publishRecipe applies to an upload (PNG, ≤ 256 KB, image/png).
import { describe, expect, it } from 'vitest';
import { ICON_MAX_BYTES } from '@once/store-client/types';
import { iconProblem, uploadPath } from '../src/icons';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('iconProblem', () => {
  it('accepts a PNG at the size limit', () => {
    expect(ICON_MAX_BYTES).toBe(256 * 1024);
    expect(iconProblem({ size: ICON_MAX_BYTES, contentType: 'image/png' }, PNG)).toBeUndefined();
  });

  it('rejects a file over 256 KB', () => {
    expect(iconProblem({ size: ICON_MAX_BYTES + 1, contentType: 'image/png' }, PNG)).toMatch(/256 KB/);
  });

  it('rejects other content types and non-PNG bytes', () => {
    expect(iconProblem({ size: 10, contentType: 'image/jpeg' }, PNG)).toMatch(/image\/png/);
    expect(iconProblem({ size: 10 }, PNG)).toMatch(/image\/png/);
    expect(iconProblem({ size: 10, contentType: 'image/png' }, Uint8Array.from([0xff, 0xd8, 0xff]))).toMatch(/PNG file/);
  });

  it('keeps uploads apart from public icons', () => {
    expect(uploadPath('abc')).toBe('iconUploads/abc.png');
  });
});
