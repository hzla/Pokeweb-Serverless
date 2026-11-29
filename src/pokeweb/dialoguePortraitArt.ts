import { readAscii, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import type { NARC } from "../nds/narc";

// Outline the final DS silhouette using its original coverage mask. Cardinal
// neighbors keep diagonals one pixel wide. The canvas ends at the dialogue rim.
export type PortraitImage = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

export function outlineSilhouette(image: PortraitImage) {
  const { width, height, data } = image;
  const original = new Uint8Array(data);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const pixel = (y * width + x) * 4;
      const alpha = pixel + 3;
      if (original[alpha]) continue;
      const touchesArt = (x > 0 && original[alpha - 4]) || (x + 1 < width && original[alpha + 4])
        || (y > 0 && original[alpha - width * 4]) || (y + 1 < height && original[alpha + width * 4]);
      if (touchesArt) data.set([49, 41, 58, 255], pixel);
    }
  }
}

// Append portrait resources to the field's bitmap sprite archive. Member 4
// already animates cell zero with the required one-frame static sequence.
export function appendCutout256(archive: NARC, image: PortraitImage) {
  if (archive.files.length < 9) throw new Error("Missing native bitmap sprite members.");
  if (image.width <= 0 || image.width > 160 || image.width % 8 !== 0 || image.height !== 80
      || image.data.length !== image.width * image.height * 4) throw new Error("Invalid portrait dimensions.");
  const indices = new Map<number, number>();
  const palette = new Uint8Array(512);
  const tiles: Uint8Array[] = [];
  const oams: number[][] = [];
  for (let cy = 0; cy < image.height; cy += 16) {
    for (let cx = 0; cx < image.width; cx += 32) {
      const chars = new Uint8Array(512);
      for (let y = 0; y < 16; ++y) {
        for (let x = 0; x < 32 && cx + x < image.width; ++x) {
          const pixel = ((cy + y) * image.width + cx + x) * 4;
          const [r, g, b, a] = image.data.subarray(pixel, pixel + 4);
          if (a === 0) continue;
          if (a !== 255) throw new Error("Portrait alpha must be binary.");
          const rgb = (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10);
          let index = indices.get(rgb);
          if (index === undefined) {
            index = indices.size + 1;
            if (index > 255) throw new Error("8bpp requires one transparent palette entry.");
            indices.set(rgb, index);
            writeU16(palette, index * 2, rgb);
          }
          const tile = (y >> 3) * 4 + (x >> 3);
          chars[tile * 64 + (y & 7) * 8 + (x & 7)] = index;
        }
      }
      if (!chars.some(Boolean)) continue;
      // Center the cell on the visible canvas so the same graphics can flip in place.
      oams.push([0x6000 | ((cy - 40) & 255), 0x8000 | ((cx - image.width / 2) & 511), tiles.length * 8]);
      tiles.push(chars);
    }
  }
  function nitro(magic: string, block: string, data: Uint8Array, version = 0x100) {
    const file = new Uint8Array(24 + data.length);
    file.set(new TextEncoder().encode(magic));
    writeU16(file, 4, 0xfeff);
    writeU16(file, 6, version);
    writeU32(file, 8, file.length);
    writeU16(file, 12, 16);
    writeU16(file, 14, 1);
    file.set(new TextEncoder().encode(block), 16);
    writeU32(file, 20, 8 + data.length);
    file.set(data, 24);
    return file;
  }
  if (!tiles.length) throw new Error("Portrait has no visible pixels.");
  const charHeader = new Uint8Array(archive.files[5].subarray(24, 48));
  if (charHeader.length !== 24 || readU32(charHeader, 8) !== 0x100010) throw new Error("Unexpected bitmap sprite archive layout.");
  writeU32(charHeader, 4, 4); // PLTT256
  writeU32(charHeader, 16, tiles.length * 512);
  const pltt = new Uint8Array(16 + palette.length);
  writeU32(pltt, 0, 4);
  writeU32(pltt, 4, 1); // Extended OBJ palette
  writeU32(pltt, 8, palette.length);
  writeU32(pltt, 12, 16);
  pltt.set(palette, 16);
  const cell = new Uint8Array((32 + oams.length * 6 + 3) & ~3);
  writeU16(cell, 0, 1);
  writeU32(cell, 4, 24);
  writeU32(cell, 8, 1); // 1D 64 KiB mapping
  writeU16(cell, 24, oams.length);
  writeU16(cell, 26, 24); // Bounding radius in four-pixel units
  oams.forEach((attrs, i) => attrs.forEach((attr, j) => writeU16(cell, 32 + i * 6 + j * 2, attr)));
  const chars = new Uint8Array(charHeader.length + tiles.length * 512);
  chars.set(charHeader);
  tiles.forEach((tile, index) => chars.set(tile, charHeader.length + index * 512));
  archive.files.push(nitro("RGCN", "RAHC", chars, 0x101),
    nitro("RLCN", "TTLP", pltt), nitro("RECN", "KBEC", cell));
  return { visibleColors: indices.size, characterBytes: tiles.length * 512 };
}

export const FIELD_PORTRAIT_WIDTH = 160;
export const FIELD_PORTRAIT_HEIGHT = 80;
export const FIELD_PORTRAIT_X = 88;
export const FIELD_PORTRAIT_Y = 66;
export const FIELD_PORTRAIT_OPCODE = 0x2f0;

export function expandPortraitChannel(channel: number): number {
  return ((channel & 31) << 3) | ((channel & 31) >> 2);
}

export function readFieldPortrait(archive: NARC, member: number): PortraitImage {
  const { files } = archive;
  const [chr, pal, cell] = files.slice(member, member + 3);
  const width = FIELD_PORTRAIT_WIDTH, height = FIELD_PORTRAIT_HEIGHT;
  if (!chr || !pal || !cell || chr.length < 48 || pal.length !== 552 || cell.length < 56
      || readAscii(chr, 0, 4) !== "RGCN" || readAscii(pal, 0, 4) !== "RLCN" || readAscii(cell, 0, 4) !== "RECN"
      || readU32(chr, 28) !== 4 || readU32(pal, 24) !== 4 || readU32(pal, 28) !== 1
      || readU16(cell, 24) !== 1 || readU32(cell, 28) !== 24 || readU32(cell, 32) !== 1) {
    throw new Error(`Portrait ${member} has an invalid sprite resource.`);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const count = readU16(cell, 48);
  if (!count || count > 25 || 56 + count * 6 > cell.length || readU32(chr, 40) !== count * 512
      || chr.length !== 48 + count * 512) throw new Error(`Portrait ${member} has invalid tiles.`);
  for (let i = 0; i < count; ++i) {
    const at = 56 + i * 6;
    const attr0 = readU16(cell, at), attr1 = readU16(cell, at + 2);
    const x = ((attr1 & 255) - (attr1 & 256)) + width / 2;
    const y = ((attr0 & 127) - (attr0 & 128)) + height / 2;
    if (attr0 >>> 8 !== 0x60 || attr1 >>> 9 !== 0x40 || readU16(cell, at + 4) !== i * 8
        || x < 0 || x + 32 > width || y < 0 || y + 16 > height) throw new Error(`Portrait ${member} has invalid bounds.`);
    for (let py = 0; py < 16; ++py) for (let px = 0; px < 32; ++px) {
      const tile = (py >> 3) * 4 + (px >> 3);
      const index = chr[48 + i * 512 + tile * 64 + (py & 7) * 8 + (px & 7)];
      if (!index) continue;
      const color = readU16(pal, 40 + index * 2);
      data.set([expandPortraitChannel(color), expandPortraitChannel(color >> 5), expandPortraitChannel(color >> 10), 255], ((y + py) * width + x + px) * 4);
    }
  }
  return { width, height, data };
}
