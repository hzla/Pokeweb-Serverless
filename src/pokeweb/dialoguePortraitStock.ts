import { decodePng } from "../customUi/assets";
import { readAscii, readU32 } from "../nds/binary";
import type { NARC } from "../nds/narc";
import { expandPortraitChannel, FIELD_PORTRAIT_HEIGHT, FIELD_PORTRAIT_WIDTH, type PortraitImage } from "./dialoguePortraitArt";
import { parseNitroPalette } from "./nitroBg";
import { decompressNitro } from "./pokemonSpriteModel";

// Native cut-in character textures, palette, and optional portrait viewport.
export const STOCK_VS_PORTRAITS = [
  { name: "Cheren", chars: 1, palette: 54 },
  { name: "Roxie", chars: 2, palette: 55 },
  { name: "Burgh", chars: 3, palette: 56 },
  { name: "Elesa", chars: 4, palette: 57 },
  { name: "Clay", chars: 5, palette: 58 },
  { name: "Skyla", chars: 6, palette: 59 },
  { name: "Drayden", chars: 7, palette: 60 },
  { name: "Marlon", chars: 8, palette: 61 },
  { name: "Hugh", chars: 0, palette: 53 },
  { name: "Shauntal", chars: 9, palette: 62 },
  { name: "Grimsley", chars: 10, palette: 63 },
  { name: "Marshal", chars: 11, palette: 64 },
  { name: "Caitlin", chars: 12, palette: 65 },
  { name: "Iris", chars: 13, palette: 66, height: 88 },
  { name: "Alder", chars: 45, palette: 71 },
  { name: "Colress", chars: 46, palette: 68 },
  { name: "Nate", chars: 47, palette: 72 },
  { name: "Rosa", chars: 50, palette: 74 },
] as const;

type StockPortraitBaseline = {
  baseFingerprint: number;
  legacyFingerprint: number;
};
type StockPortraitTop = StockPortraitBaseline & {
  url: URL;
  extendedBand?: StockPortraitBaseline & { height: number };
};
const stockTops: Readonly<Partial<Record<string, StockPortraitTop>>> = {
  Cheren: {
    url: new URL("../assets/dialogue-portraits/Cheren.png", import.meta.url),
    baseFingerprint: 1262528461, legacyFingerprint: 611167502,
    extendedBand: { height: 17, baseFingerprint: 2735636837, legacyFingerprint: 133518214 },
  },
  Roxie: {
    url: new URL("../assets/dialogue-portraits/Roxie.png", import.meta.url),
    baseFingerprint: 3967521540, legacyFingerprint: 2770396565,
    // The supplied outline correction extends eight rows below the original cutoff.
    extendedBand: { height: 24, baseFingerprint: 345042809, legacyFingerprint: 3963490460 },
  },
  Burgh: { url: new URL("../assets/dialogue-portraits/Burgh.png", import.meta.url), baseFingerprint: 113820638, legacyFingerprint: 3653764209 },
  Elesa: {
    url: new URL("../assets/dialogue-portraits/Elesa.png", import.meta.url),
    baseFingerprint: 3640882255, legacyFingerprint: 4141943872,
    extendedBand: { height: 18, baseFingerprint: 2620676975, legacyFingerprint: 3786058056 },
  },
  Clay: { url: new URL("../assets/dialogue-portraits/Clay.png", import.meta.url), baseFingerprint: 3464311525, legacyFingerprint: 2140767439 },
  Skyla: { url: new URL("../assets/dialogue-portraits/Skyla.png", import.meta.url), baseFingerprint: 2900068297, legacyFingerprint: 2722581009 },
  Drayden: { url: new URL("../assets/dialogue-portraits/Drayden.png", import.meta.url), baseFingerprint: 3502534845, legacyFingerprint: 1272849717 },
  Marlon: {
    url: new URL("../assets/dialogue-portraits/Marlon.png", import.meta.url),
    baseFingerprint: 1245209093, legacyFingerprint: 3763227997,
    extendedBand: { height: 17, baseFingerprint: 2979449779, legacyFingerprint: 334354811 },
  },
};
const GYM_LEADER_CUTOFF = FIELD_PORTRAIT_HEIGHT - 64;
const loadedTops = new WeakMap<StockPortraitTop, Promise<Uint8ClampedArray>>();

async function readTopPng(name: string, url: URL, bandHeight: number): Promise<Uint8ClampedArray> {
  let bytes: Uint8Array;
  if (import.meta.env.SSR && url.protocol === "file:") {
    // The ROM build scripts run from source, where the PNG URL names a local file.
    const fsModule = "node:fs/promises";
    const { readFile } = await import(/* @vite-ignore */ fsModule) as typeof import("node:fs/promises");
    bytes = await readFile(url);
  } else {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load the stock portrait top for ${name}.`);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  const { width, height, pixels } = decodePng(bytes);
  if (width !== FIELD_PORTRAIT_WIDTH || height !== bandHeight) {
    throw new Error(`The stock portrait top for ${name} must be ${FIELD_PORTRAIT_WIDTH}×${bandHeight} pixels.`);
  }
  return pixels;
}

/** Add the bundled pixels above the native stock art on a prepared field canvas. */
export async function completeStockVsPortrait(name: string, image: PortraitImage, installed = false): Promise<PortraitImage> {
  const top = stockTops[name];
  if (!top || image.width !== FIELD_PORTRAIT_WIDTH || image.height !== FIELD_PORTRAIT_HEIGHT) return image;
  const stride = image.width * 4;
  const cutoff = GYM_LEADER_CUTOFF * stride;
  const bandHeight = top.extendedBand?.height ?? GYM_LEADER_CUTOFF;
  const bandEnd = bandHeight * stride;
  const previous = image.data.subarray(0, bandEnd);
  // Leave customized VS banner sources alone. Managed stock entries can refresh
  // their existing extension as long as the native portion outside it matches.
  if (!installed && image.data.subarray(0, cutoff).some(Boolean)) return image;
  const baseline = installed ? top.extendedBand ?? top : top;
  let fingerprint = 0x811c9dc5;
  for (const byte of image.data.subarray(installed ? bandEnd : cutoff)) fingerprint = Math.imul(fingerprint ^ byte, 0x01000193);
  fingerprint >>>= 0;
  const legacy = fingerprint === baseline.legacyFingerprint;
  if (!legacy && fingerprint !== baseline.baseFingerprint) return image;

  let loading = loadedTops.get(top);
  if (!loading) {
    loading = readTopPng(name, top.url, bandHeight).catch(error => {
      loadedTops.delete(top);
      throw error;
    });
    loadedTops.set(top, loading);
  }
  const pixels = await loading;
  const band = new Uint8ClampedArray(bandEnd);
  for (let at = 0; at < bandEnd; at += 4) {
    if (pixels[at + 3] < 128) continue;
    for (let c = 0; c < 3; ++c) {
      const native = pixels[at + c] >> 3;
      // Older installations rounded the shifted 5-bit channels as if they were full-range.
      band[at + c] = expandPortraitChannel(legacy ? Math.round((native << 3) * 31 / 255) : native);
    }
    band[at + 3] = 255;
  }
  if (band.every((byte, i) => byte === previous[i])) return image;
  const data = new Uint8ClampedArray(image.data);
  data.set(band);
  return { ...image, data };
}

export function readStockVsPortrait(archive: NARC, index: number): PortraitImage {
  const spec = STOCK_VS_PORTRAITS[index];
  const packed = spec && archive.files[spec.chars], paletteFile = spec && archive.files[spec.palette];
  if (!packed?.length || !paletteFile?.length) throw new Error("The stock VS trainer artwork is missing.");
  const chars = packed[0] === 0x10 || packed[0] === 0x11 ? decompressNitro(packed) : packed;
  if (readAscii(chars, 0, 4) !== "RGCN" || readAscii(chars, 16, 4) !== "RAHC" ||
      readU32(chars, 28) !== 3 || readU32(chars, 40) !== 8192 || chars.length < 48 + 8192)
    throw new Error(`The stock ${spec.name} texture uses an unsupported layout.`);
  const palette = parseNitroPalette(paletteFile);
  if (palette.length < 16) throw new Error(`The stock ${spec.name} palette is incomplete.`);
  if (stockTops[spec.name]) {
    // Full 8-bit expansion keeps the native RGB555 colors exact through field preparation.
    for (const color of palette) for (let c = 0; c < 3; ++c) color[c] = expandPortraitChannel(color[c] >> 3);
  }
  const width = 128, height = "height" in spec ? spec.height : 128;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; ++y) for (let x = 0; x < width; ++x) {
    const tile = (y >> 3) * 16 + (x >> 3);
    const value = chars[48 + tile * 32 + (y & 7) * 4 + ((x & 7) >> 1)];
    const index = (value >> ((x & 1) * 4)) & 15;
    if (index) data.set(palette[index], (y * width + x) * 4);
  }
  return { width, height, data };
}
