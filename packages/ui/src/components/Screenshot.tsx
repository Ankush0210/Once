import type { ImageRef } from '@once/spec';

export type ScreenshotProps = { alt: string; caption?: string } & ({ image: ImageRef; src?: never } | { src: string; image?: never });

export function Screenshot({ image, src, alt, caption }: ScreenshotProps) {
  return (
    <figure className="once-shot">
      <img src={image ? `data:${image.mime};base64,${image.data}` : src} alt={alt} loading="lazy" />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
