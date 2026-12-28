// Makes icon.png (512x512): a purple rounded square with a simple TV shape.
// Drawn here from plain shapes, so no outside artwork is used.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const W = 512, H = 512;
const px = Buffer.alloc(W * H * 4);

function inRounded(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let r = 0, g = 0, b = 0, a = 0;
    if (inRounded(x, y, 0, 0, W - 1, H - 1, 110)) {
      const t = (x + y) / (W + H);
      r = Math.round(196 + (94 - 196) * t); g = Math.round(97 + (0 - 97) * t); b = Math.round(247 + (146 - 247) * t); a = 255;
      // screen
      if (inRounded(x, y, 96, 130, 416, 350, 28)) { r = 251; g = 240; b = 255; }
      if (inRounded(x, y, 120, 154, 392, 326, 16)) {
        const s = (x - 120) / 272; r = Math.round(27 + 60 * s); g = 1; b = Math.round(44 + 80 * s);
      }
      // play triangle
      const tx = x - 226, ty = y - 240;
      if (tx >= 0 && tx <= 70 && Math.abs(ty) <= (70 - tx) * 0.62) { r = 251; g = 240; b = 255; }
      // stand
      if (inRounded(x, y, 196, 372, 316, 392, 10)) { r = 251; g = 240; b = 255; }
    }
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  }
}

const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4); }

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const v of buf) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
writeFileSync(new URL('../icon.png', import.meta.url), png);
console.log('icon.png written', png.length, 'bytes');
