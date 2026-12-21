import { decodePng, encodePng, type Image } from "../customUi/assets";
import { readAscii, readU16, readU32, writeU16 } from "../nds/binary";
import { setRomFileReplacement } from "./fileSystemModel";
import { paletteColors } from "./nitroTextureWriter";
import { decompressNitro } from "./pokemonSpriteModel";
import type { ProjectState } from "./projectStore";
import type { VsArt, VsModel } from "./vsBanners";
import { encodeW2AnimLz10 } from "./w2animCodec";

export type VsTexture = { pixels: Uint8Array; colors: number[]; alpha?: Uint8Array; width?: number };

function source(m: VsModel, art: VsArt) {
  const packed = m.archive.files[art.chars], palette = m.archive.files[art.palette];
  const chars = packed && decompressNitro(packed);
  if (!chars || chars.length < 8240 || readAscii(chars, 0, 4) !== "RGCN" || readAscii(chars, 16, 4) !== "RAHC" ||
    readU32(chars, 28) !== 3 || readU32(chars, 40) !== 8192 || !palette || palette.length < 72 ||
    readAscii(palette, 0, 4) !== "RLCN" || readAscii(palette, 16, 4) !== "TTLP" || readU32(palette, 36) !== 16)
    throw new Error("Unsupported VS portrait format.");
  return { chars, palette };
}

// NCGR stores 8×8 tiles, low nibble first.
function pixelOffset(i: number) {
  return ((i >> 10) * 16 + ((i >> 3) & 15)) * 64 + ((i >> 7) & 7) * 8 + (i & 7);
}
export function readVsTexture(m: VsModel, art: VsArt): VsTexture {
  const { chars, palette } = source(m, art);
  const pixels = new Uint8Array(128 * 128);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (chars[48 + (pixelOffset(i) >> 1)] >> ((i & 1) * 4)) & 15;
  return { pixels, colors: Array.from({ length: 16 }, (_, i) => readU16(palette, 40 + i * 2)) };
}

export function saveVsTexture(project: ProjectState, m: VsModel, art: VsArt, texture: VsTexture) {
  const { chars, palette } = source(m, art);
  const next = chars.slice(), colors = palette.slice();
  if (texture.pixels.length !== 16384 || texture.colors.length !== 16 || texture.pixels.some(v => v > 15))
    throw new Error("Invalid VS texture.");
  for (let i = 0; i < texture.pixels.length; i += 2) next[48 + (pixelOffset(i) >> 1)] = texture.pixels[i] | texture.pixels[i + 1] << 4;
  texture.colors.forEach((color, i) => writeU16(colors, 40 + i * 2, color));
  if (!next.every((v, i) => v === chars[i])) m.archive.files[art.chars] = encodeW2AnimLz10(next);
  m.archive.files[art.palette] = colors;
  setRomFileReplacement(project, m.fileId, m.archive.save());
}

const channels = (v: number) => [v & 31, (v >> 5) & 31, (v >> 10) & 31];
export function vsRgb(v: number) { return channels(v).map(c => Math.round(c * 255 / 31)); }
export function vsColor(r: number, g: number, b: number) {
  return Math.round(r * 31 / 255) | Math.round(g * 31 / 255) << 5 | Math.round(b * 31 / 255) << 10;
}
export function vsImage(texture: VsTexture): Image {
  const width = texture.width ?? 128;
  const pixels = new Uint8ClampedArray(texture.pixels.length * 4);
  const palette = texture.colors.map(vsRgb);
  texture.pixels.forEach((index, i) => {
    pixels.set(palette[index], i * 4);
    pixels[i * 4 + 3] = texture.alpha?.[i] ?? (index ? 255 : 0);
  });
  return { pixels, width, height: texture.pixels.length / width };
}
export function exportVsPng(texture: VsTexture) { return encodePng(vsImage(texture)); }

export type VsSize = "auto" | 64 | 128;

/** Pixel-centred nearest-neighbour scaling preserves hard edges and transparency. */
export function resizeVsImage(image: Image, width: number, height: number): Image {
  if (image.width === width && image.height === height) return image;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const src = (Math.floor((y + .5) * image.height / height) * image.width + Math.floor((x + .5) * image.width / width)) * 4;
    pixels.set(image.pixels.subarray(src, src + 4), (y * width + x) * 4);
  }
  return { pixels, width, height };
}

export function importVsPng(bytes: Uint8Array, size: VsSize = "auto"): VsTexture {
  return importVsPortrait(decodePng(bytes), size);
}
export function importVsPortrait(image: Image, size: VsSize = "auto"): VsTexture {
  const height = size === "auto" ? (image.width / image.height >= 1.5 ? 64 : 128) : size;
  const indexed = indexVsImage(resizeVsImage(image, 128, height), 16, true);
  const pixels = new Uint8Array(16384);
  pixels.set(indexed.pixels);
  return { pixels, colors: indexed.colors };
}

export function indexVsImage(image: Image, capacity: number, transparentZero: boolean, alphaBits = 0): VsTexture {
  const { pixels, width, height } = image;
  const reserve = Number(transparentZero);
  const alpha = new Uint8Array(width * height);
  const histogram = new Map<number, number>();
  const source = new Uint16Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    const a = pixels[4 * i + 3];
    const levels = (1 << alphaBits) - 1;
    alpha[i] = levels ? Math.round(Math.round(a * levels / 255) * 255 / levels) : transparentZero && a < 128 ? 0 : 255;
    if (!alpha[i]) continue;
    const c = vsColor(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    source[i] = c;
    histogram.set(c, (histogram.get(c) ?? 0) + 1);
  }
  if (!histogram.size) throw new Error("The PNG has no visible pixels.");
  const limit = capacity - reserve;
  const colors = histogram.size > limit ? paletteColors(histogram, limit) : [...histogram.keys()];
  if (reserve) colors.unshift(0);
  const rgb = colors.map(channels);
  const indices = new Uint8Array(32768);
  for (const c of histogram.keys()) {
    let best = Infinity;
    const [r, g, b] = channels(c);
    for (let j = reserve; j < colors.length; j++) {
      const d = (rgb[j][0] - r) ** 2 + (rgb[j][1] - g) ** 2 + (rgb[j][2] - b) ** 2;
      if (d < best) { best = d; indices[c] = j; }
    }
  }
  while (colors.length < capacity) colors.push(0);
  return { width, alpha, colors, pixels: Uint8Array.from(source, (c, i) => alpha[i] ? indices[c] : 0) };
}
