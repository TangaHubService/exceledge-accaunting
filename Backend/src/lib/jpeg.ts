import { HttpError } from "./http";

export type PdfImage = { data: Buffer; width: number; height: number; colours: number };

const PREFIX = "data:image/jpeg;base64,";
/** The logo travels with the company profile on every screen load, so it is kept small. */
export const MAX_LOGO_BYTES = 100 * 1024;

/** Size and colour count from the JPEG's frame header, or null when it isn't a JPEG a PDF can hold as it is. */
export function readJpeg(data: Buffer): PdfImage | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < data.length; ) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1];
    const size = data.readUInt16BE(at + 2);
    // Baseline and progressive frames; C4, C8 and CC are tables, not frames.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const image = { data, height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7), colours: data[at + 9] };
      return image.width && image.height && (image.colours === 1 || image.colours === 3) ? image : null;
    }
    if (size < 2) return null;
    at += 2 + size;
  }
  return null;
}

/** A logo as the browser sends it, checked by its contents rather than by the type it claims. */
export function logoFromDataUrl(value: string): PdfImage {
  if (!value.startsWith(PREFIX)) throw new HttpError(400, "logo: Send the logo as a JPEG image");
  const data = Buffer.from(value.slice(PREFIX.length), "base64");
  if (data.length > MAX_LOGO_BYTES) throw new HttpError(400, "logo: The logo is too large");
  const image = readJpeg(data);
  if (!image) throw new HttpError(400, "logo: This file isn't an image that can be printed");
  return image;
}

/** The saved logo, or undefined when there is none, so a damaged one never stops a document. */
export function savedLogo(value: string | null | undefined): PdfImage | undefined {
  if (!value?.startsWith(PREFIX)) return undefined;
  return readJpeg(Buffer.from(value.slice(PREFIX.length), "base64")) ?? undefined;
}
