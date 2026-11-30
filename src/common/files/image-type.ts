// the image types we accept for uploads
export interface ImageType {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  extension: 'png' | 'jpg' | 'webp';
}

// every png, jpeg and webp file starts with the same few bytes, so we check
// those instead of trusting the type the client sends, which could be a
// script or html file labelled as image/png
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
// webp is "RIFF", 4 bytes of file size, then "WEBP"
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

// returns the real type of the image from its first bytes,
// or null if it isn't a png, jpeg or webp
export function detectImageType(content: Buffer): ImageType | null {
  if (startsWith(content, PNG)) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (startsWith(content, JPEG)) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (startsWith(content, RIFF) && startsWith(content, WEBP, 8)) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  return null;
}

// true if content has these bytes starting at offset
function startsWith(content: Buffer, bytes: number[], offset = 0): boolean {
  return (
    content.length >= offset + bytes.length &&
    bytes.every((byte, i) => content[offset + i] === byte)
  );
}
