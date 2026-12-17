/**
 * Intel HEX → flash image. Unused flash reads as 0xFF (erased), as on a real
 * part. Throws HexFormatError for anything that isn't a valid image that fits.
 */

export class HexFormatError extends Error {}

export interface FlashImage {
  bytes: Uint8Array;
  /** Highest address written + 1. */
  size: number;
}

export function parseIntelHex(text: string, flashBytes: number): FlashImage {
  const bytes = new Uint8Array(flashBytes).fill(0xff);
  let upper = 0;
  let size = 0;
  let eof = false;
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!.trim();
    if (!line) continue;
    const where = `line ${n + 1}`;
    if (eof) throw new HexFormatError(`${where}: data after the end-of-file record`);
    if (!line.startsWith(':') || line.length < 11 || (line.length - 1) % 2 !== 0 || !/^:[0-9A-Fa-f]+$/.test(line)) throw new HexFormatError(`${where}: not an Intel HEX record`);
    const rec = new Uint8Array((line.length - 1) / 2);
    for (let i = 0; i < rec.length; i++) rec[i] = parseInt(line.slice(1 + 2 * i, 3 + 2 * i), 16);
    const count = rec[0]!;
    if (rec.length !== count + 5) throw new HexFormatError(`${where}: byte count does not match the record length`);
    if (rec.reduce((a, b) => a + b, 0) & 0xff) throw new HexFormatError(`${where}: checksum mismatch`);
    const addr = (rec[1]! << 8) | rec[2]!;
    const type = rec[3]!;
    switch (type) {
      case 0x00: {
        const start = upper + addr;
        if (start + count > flashBytes) throw new HexFormatError(`${where}: data at 0x${start.toString(16)} is beyond the ${flashBytes}-byte flash`);
        bytes.set(rec.subarray(4, 4 + count), start);
        size = Math.max(size, start + count);
        break;
      }
      case 0x01:
        eof = true;
        break;
      case 0x02:
        upper = ((rec[4]! << 8) | rec[5]!) << 4;
        break;
      case 0x04:
        upper = ((rec[4]! << 8) | rec[5]!) << 16;
        break;
      case 0x03:
      case 0x05:
        break;
      default:
        throw new HexFormatError(`${where}: unsupported record type ${type.toString(16).padStart(2, '0')}`);
    }
  }
  if (!eof) throw new HexFormatError('missing end-of-file record');
  if (size === 0) throw new HexFormatError('the image contains no program data');
  return { bytes, size };
}
