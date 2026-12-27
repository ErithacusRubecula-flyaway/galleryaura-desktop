/** libvips has no BMP loader; this covers uncompressed 1/4/8/24/32 bit files. */
export interface RawImage { data: Buffer; width: number; height: number; channels: 3 }

export function bmpSize(head: Buffer): { width: number; height: number } | null {
  if (head.length < 26 || head.toString('latin1', 0, 2) !== 'BM') return null;
  if (head.readUInt32LE(14) === 12) return { width: head.readUInt16LE(18), height: head.readUInt16LE(20) };
  return { width: Math.abs(head.readInt32LE(18)), height: Math.abs(head.readInt32LE(22)) };
}

export function decodeBmp(buf: Buffer): RawImage | null {
  const size = bmpSize(buf);
  if (!size || buf.length < 54 || buf.readUInt32LE(14) < 40) return null;
  const { width, height } = size;
  const offset = buf.readUInt32LE(10);
  const bits = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  if (![1, 4, 8, 24, 32].includes(bits) || !(compression === 0 || (compression === 3 && bits === 32))) return null;
  const stride = Math.floor((bits * width + 31) / 32) * 4;
  if (!width || !height || width * height > 100_000_000 || offset + stride * height > buf.length) return null;
  const palette = 14 + buf.readUInt32LE(14);
  const bottomUp = buf.readInt32LE(22) > 0;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = offset + stride * (bottomUp ? height - 1 - y : y);
    for (let x = 0; x < width; x++) {
      let p: number;
      if (bits >= 24) p = row + x * (bits / 8);
      else {
        const byte = buf[row + Math.floor((x * bits) / 8)]!;
        const index = (byte >> (8 - bits - ((x * bits) % 8))) & ((1 << bits) - 1);
        p = palette + index * 4;
      }
      const o = (y * width + x) * 3;
      data[o] = buf[p + 2]!;
      data[o + 1] = buf[p + 1]!;
      data[o + 2] = buf[p]!;
    }
  }
  return { data, width, height, channels: 3 };
}
