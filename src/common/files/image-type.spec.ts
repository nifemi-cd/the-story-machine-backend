import { detectImageType } from './image-type.js';

// the first bytes of each format, followed by some made up image data
const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const webp = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBPVP8 '),
]);

describe('detectImageType', () => {
  it.each([
    ['png', png, { mimeType: 'image/png', extension: 'png' }],
    ['jpeg', jpeg, { mimeType: 'image/jpeg', extension: 'jpg' }],
    ['webp', webp, { mimeType: 'image/webp', extension: 'webp' }],
  ])('recognises a %s from its first bytes', (_label, content, expected) => {
    expect(detectImageType(content)).toEqual(expected);
  });

  it.each([
    ['plain text', Buffer.from('Once upon a time')],
    ['an html page', Buffer.from('<html><script>alert(1)</script></html>')],
    ['an empty file', Buffer.alloc(0)],
    ['a gif, which we do not accept', Buffer.from('GIF89a')],
    // wav audio files also start with RIFF, but not RIFF....WEBP
    [
      'a RIFF file that is not webp',
      Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.alloc(4),
        Buffer.from('WAVE'),
      ]),
    ],
    ['a png header cut short', png.subarray(0, 4)],
  ])('returns null for %s', (_label, content) => {
    expect(detectImageType(content)).toBeNull();
  });
});
