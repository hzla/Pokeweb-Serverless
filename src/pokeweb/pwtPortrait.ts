import { readAscii, readU16, readU32, writeU16 } from "../nds/binary";
import { recordGenericChange } from "./actionChangelog";
import { quantizeFrames } from "./gifAnimationFrames";
import { decompressNitro, type RgbaImageData } from "./pokemonSpriteModel";
import { markDirty, type ProjectState } from "./projectStore";
import { decodeTrainerSpriteStaticGraphic, getTrainerClassSpriteAnimation, trainerGraphicIndexForClass } from "./trainerSpriteModel";
import { encodeW2AnimLz10 } from "./w2animCodec";

export type PortraitCrop = { x: number; y: number; size: number };
export function portraitSources(project: ProjectState, id: number): RgbaImageData[] {
  try {
    const frames = getTrainerClassSpriteAnimation(project, id).frames
      .map(({ width, height, rgba }) => ({ width, height, pixels: rgba })).filter(visible);
    if (frames.length) return frames;
  } catch { /* Static sprites can still be used without an animation. */ }
  const start = trainerGraphicIndexForClass(project, id) * 8;
  const image = decodeTrainerSpriteStaticGraphic(project.narcs.trainer_sprites?.rawFiles.slice(start, start + 8) ?? []);
  if (!visible(image)) throw Error("Empty sprite. Import a PNG instead.");
  return [image];
}

export function visible(image: RgbaImageData) {
  return image.pixels.some((v, i) => i % 4 === 3 && v >= 128);
}

export function headCrop(image: RgbaImageData): PortraitCrop {
  const { width, height, pixels } = image;
  const solid = (x: number, y: number) => pixels[4 * (y * width + x) + 3] >= 128;
  let top = height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (solid(x, y)) top = Math.min(top, y);
  }
  if (top === height) throw Error("The source image is empty.");
  const size = 32;
  let total = 0, count = 0;
  for (let y = top; y <= Math.min(height - 1, top + Math.floor(size * 0.6)); y++) {
    for (let x = 0; x < width; x++) if (solid(x, y)) { total += x; count++; }
  }
  return { x: Math.max(0, Math.min(width - size, Math.round(total / count - size / 2))),
    y: Math.max(0, Math.min(height - size, top - 1)), size };
}

// Overlay 134 copies tile columns 28–31 from four 32-tile rows, then loads
// the first 16 palette entries. The rest of the NCGR is unrelated artwork.
function offset(i: number) {
  const x = i % 32, y = i >> 5;
  return 48 + ((y >> 3) * 32 + 28 + (x >> 3)) * 32 + (y % 8) * 4 + ((x % 8) >> 1);
}

function pair(project: ProjectState, id: number) {
  const files = project.narcs.pwt_portraits?.rawFiles;
  if (!files || !files.length || files.length % 2 || !Number.isInteger(id) || id < 0 || id > 255)
    throw Error("Invalid PWT monitor archive or trainer class.");
  const missing = id * 2 >= files.length;
  const index = missing ? 0 : id * 2;
  const source = files[index];
  const tiles = source[0] === 0x10 || source[0] === 0x11 ? decompressNitro(source) : source.slice();
  const palette = files[index + 1].slice();
  if (readAscii(tiles, 0, 4) !== "RGCN" || tiles.length < 4144 || readU32(tiles, 28) !== 3 ||
      readU16(tiles, 26) !== 32 || readU32(tiles, 44) !== 24 || readAscii(palette, 0, 4) !== "RLCN" ||
      palette.length < 72 || readU32(palette, 36) !== 16) throw Error("Unsupported PWT monitor graphic layout.");
  if (missing) { tiles.fill(0, 48, 4144); palette.fill(0, 40, 72); }
  return { tiles, palette, missing };
}

function decode(tiles: Uint8Array, palette: Uint8Array): RgbaImageData {
  const pixels = new Uint8ClampedArray(4096);
  for (let i = 0; i < 1024; i++) {
    const index = (tiles[offset(i)] >> (4 * (i % 2))) & 15;
    if (!index) continue;
    const color = readU16(palette, 40 + 2 * index);
    for (let c = 0; c < 3; c++) pixels[i*4+c] = ((color >> (5*c)) & 31) * 255 / 31;
    pixels[i*4+3] = 255;
  }
  return { width: 32, height: 32, pixels };
}

export function readPortrait(project: ProjectState, id: number) {
  const { tiles, palette } = pair(project, id);
  return decode(tiles, palette);
}

export function preparePortrait(project: ProjectState, id: number, image: RgbaImageData, crop: PortraitCrop) {
  const { x, y, size } = crop;
  if (![x,y,size].every(Number.isInteger) || size !== 32 || x < 0 || y < 0 || x + size > image.width || y + size > image.height)
    throw Error("Keep the crop inside the image.");
  const { tiles, palette } = pair(project, id);
  let pixels: Uint8ClampedArray = new Uint8ClampedArray(4096);
  const color = (i: number) => (pixels[i] >> 3) | ((pixels[i+1] >> 3) << 5) | ((pixels[i+2] >> 3) << 10);
  const colors = new Set<number>();
  for (let i = 0; i < 1024; i++) {
    const sx = x + i % 32;
    const sy = y + (i >> 5);
    const at = 4 * (sy * image.width + sx);
    if (image.pixels[at+3] < 128) continue;
    pixels.set(image.pixels.subarray(at, at+4), i*4);
    colors.add(color(i*4));
  }
  if (!colors.size) throw Error("Move the crop onto the sprite.");
  if (colors.size > 15) pixels = quantizeFrames([{ width: 32, height: 32, pixels, index: 0, delayMs: 0 }], 15).frames[0].pixels;
  const indices = new Map<number, number>();
  // Reuse existing colour slots where possible.
  for (let i = 0; i < 4096; i += 4) if (pixels[i+3]) {
    const rgb = color(i);
    for (let j = 1; j < 16; j++) if (readU16(palette, 40 + j*2) === rgb) { indices.set(rgb,j); break; }
  }
  const free = Array.from({length:15}, (_,i) => i+1).filter(j => ![...indices.values()].includes(j));
  for (let i = 0; i < 1024; i++) {
    let index = 0;
    if (pixels[i*4+3]) {
      const rgb = color(i*4);
      index = indices.get(rgb) ?? free.shift()!;
      indices.set(rgb, index);
      writeU16(palette, 40 + 2*index, rgb);
    }
    const pos = offset(i);
    if (i % 2) tiles[pos] |= index << 4;
    else tiles[pos] = index;
  }
  return { id, tiles, palette, preview: decode(tiles, palette) };
}

export function savePortrait(project: ProjectState, prepared: ReturnType<typeof preparePortrait>) {
  const { id, tiles, palette } = prepared;
  const store = project.narcs.pwt_portraits!;
  const files = store.rawFiles;
  const encoded = encodeW2AnimLz10(tiles);
  if (id * 2 >= files.length) {
    const blank = pair(project, id);
    const empty = encodeW2AnimLz10(blank.tiles);
    while (files.length < id * 2) files.push(empty.slice(), blank.palette.slice());
    store.structureDirty = true;
  }
  files[id*2] = encoded;
  files[id*2+1] = palette;
  store.fileCount = files.length;
  for (const file of [id*2, id*2+1]) {
    store.records.delete(file);
    markDirty(project, "pwt_portraits", file);
  }
  recordGenericChange(project, "pwt_portraits", `Updated PWT monitor portrait for class #${id}.`);
}
