import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { parseNitroBackground, parseNitroPalette, type NitroBackgroundImage, type NitroPaletteData } from "./nitroBg";
import { layoutBw2Dialogue, parseBw2DialogueFont, type DialogueFont } from "./bw2DialoguePreview";
import type { ProjectState } from "./projectStore";

type SummaryDescriptionKind = "move" | "ability";
export type DescriptionKind = SummaryDescriptionKind | "item";
export type DescriptionAssets = { font: DialogueFont; ink: NitroPaletteData; lightInk: NitroPaletteData; move: Uint8ClampedArray; ability: Uint8ClampedArray };
type DescriptionBox = { width: number; height: number; x: number; y: number; lineWidth: number; rows: number; clipBottom?: number };
type BagDescriptionAssets = { font: DialogueFont; ink: NitroPaletteData; background: Uint8ClampedArray; box: DescriptionBox };
export const DESCRIPTION_BOXES = {
  move: { width: 256, height: 48, x: 8, y: 0, lineWidth: 240, rows: 3 },
  ability: { width: 176, height: 48, x: 8, y: 16, lineWidth: 160, rows: 2 },
} as const;

function cropBackground(image: NitroBackgroundImage, left: number, top: number, width: number, height: number): Uint8ClampedArray {
  const output = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * image.width + left) * 4;
    output.set(image.rgba.subarray(start, start + width * 4), y * width * 4);
  }
  return output;
}

/** Decode only the static Summary panels and normal game font; no ROM artwork is shipped. */
export function decodeDescriptionAssets(font: readonly Uint8Array[], summary: readonly Uint8Array[], bw1 = false): DescriptionAssets {
  const characters = bw1 ? 10 : 12, abilityScreen = bw1 ? 73 : 75, moveScreen = bw1 ? 74 : 76;
  if (!font[0] || !font[6] || !font[7] || !summary[characters] || !summary[abilityScreen] || !summary[moveScreen] || !summary[0]) throw Error("The ROM is missing its Summary description resources.");
  const crop = (screen: number, left: number, top: number, width: number, height: number) => {
    const image = parseNitroBackground(0, summary[screen], summary[characters], summary[0]);
    if (image.warnings.length || left + width > image.width || top + height > image.height) throw Error("Unsupported Summary description graphics.");
    return cropBackground(image, left, top, width, height);
  };
  return { font: parseBw2DialogueFont(font[0]), ink: parseNitroPalette(font[6]), lightInk: parseNitroPalette(font[7]), move: crop(moveScreen, 0, 104, 256, 48), ability: crop(abilityScreen, 40, 144, 176, 48) };
}

/** The field Bag draws text over the two sub-screen background layers. */
export function decodeBagDescriptionAssets(font: readonly Uint8Array[], bag: readonly Uint8Array[], bw1: boolean): BagDescriptionAssets {
  if (!font[0] || !bag[6] || !bag[7] || !bag[8] || !bag[17] || !bag[23]) throw Error("The ROM is missing its Bag description resources.");
  const box = { width: 256, height: 64, x: 16, y: 8, lineWidth: bw1 ? 224 : 232, rows: 3, clipBottom: 60 };
  const backdrop = parseNitroBackground(7, bag[7], bag[6], bag[8]);
  const frame = parseNitroBackground(23, bag[23], bag[17], bag[8], { transparentIndexZero: true });
  const top = 92;
  if ([backdrop, frame].some(layer => layer.warnings.length || layer.width < box.width || layer.height < top + box.height)) {
    throw Error("Unsupported Bag description graphics.");
  }
  const background = cropBackground(backdrop, 0, top, box.width, box.height);
  const overlay = cropBackground(frame, 0, top, box.width, box.height);
  for (let at = 0; at < overlay.length; at += 4) if (overlay[at + 3]) background.set(overlay.subarray(at, at + 4), at);

  // Use the default sub-screen palette. The text printer maps its ink to indices 15 and 14.
  const palette = backdrop.indexed.palette;
  if (palette.length < 16) throw Error("The ROM is missing its Bag text palette.");
  const ink = [palette[0], palette[15], palette[14], palette[14]];
  return { font: parseBw2DialogueFont(font[0]), ink, background, box };
}

function descriptionAssetLoader<T>(paths: readonly [string, string], decode: (font: Uint8Array[], graphics: Uint8Array[], bw1: boolean) => T) {
  type Cached = { fontId: number; graphicsId: number; fontEdit?: Uint8Array; graphicsEdit?: Uint8Array; assets: T };
  const cache = new WeakMap<ProjectState, Cached>(), pending = new WeakMap<ProjectState, Promise<T>>();
  return async (project: ProjectState): Promise<T> => {
    const cached = cache.get(project);
    if (cached && cached.fontEdit === project.fileSystem?.replacements?.[cached.fontId] && cached.graphicsEdit === project.fileSystem?.replacements?.[cached.graphicsId]) return cached.assets;
    if (pending.has(project)) return pending.get(project)!;
    const loading = (async () => {
      if (!["BW", "BW2"].includes(project.session.baseRom)) throw Error("Description previews support Black/White and Black 2/White 2.");
      const { activeRomMatchesProject, loadActiveRomBytes } = await import("./persistence");
      if (!project.originalRomBytes && !await activeRomMatchesProject(project)) throw Error("Reconnect this project's source ROM to preview its game font.");
      const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
      if (!bytes) throw Error("Source ROM is unavailable.");
      const rom = new NintendoDSRom(bytes, { fileData: "view" });
      if (rom.idCode !== project.romInfo.idCode || bytes.length !== project.romInfo.size) throw Error("Preview resources do not match this project.");
      const bw1 = project.session.baseRom === "BW", fontId = rom.fileId("a/0/2/3"), graphicsId = rom.fileId(paths[bw1 ? 0 : 1]);
      const fontEdit = project.fileSystem?.replacements?.[fontId], graphicsEdit = project.fileSystem?.replacements?.[graphicsId];
      const font = new NARC((fontEdit ?? rom.files[fontId]).slice());
      const graphics = new NARC((graphicsEdit ?? rom.files[graphicsId]).slice());
      const assets = decode(font.files, graphics.files, bw1);
      cache.set(project, { fontId, graphicsId, fontEdit, graphicsEdit, assets });
      return assets;
    })();
    pending.set(project, loading);
    try { return await loading; } finally { pending.delete(project); }
  };
}

export const loadDescriptionAssets = descriptionAssetLoader(["a/0/7/8", "a/0/7/7"], decodeDescriptionAssets);
export const loadBagDescriptionAssets = descriptionAssetLoader(["a/0/8/8", "a/0/8/7"], decodeBagDescriptionAssets);

type HeaderText = readonly [text: string, start: number, right: number, palette: NitroPaletteData];

function renderDescriptionBox(font: DialogueFont, ink: NitroPaletteData, background: Uint8ClampedArray, box: DescriptionBox, text: string, header: HeaderText[] = []) {
  const rgba = background.slice();
  const layout = layoutBw2Dialogue(text, font);
  const warnings = layout.warnings.filter(w => !w.includes("exceeds 232px") && !w.includes("below the two-line dialogue box"));
  if (layout.pages.length > 1) warnings.push("Descriptions have one text box; only the first page is shown.");
  const page = layout.pages[0];
  page.widths.forEach((width, row) => {
    if (width > box.lineWidth) warnings.push(`Line ${row + 1}: ${width}px exceeds ${box.lineWidth}px by ${width - box.lineWidth}px.`);
    if (row >= box.rows && width) warnings.push(`Line ${row + 1} is outside the ${box.rows}-line description box.`);
  });
  const draw = (code: number, dx: number, dy: number, palette: NitroPaletteData, left: number, top: number, right: number, bottom: number) => {
    const glyph = font.glyphs.get(code) ?? font.fallback;
    for (let y = 0; y < font.height; y++) for (let x = 0; x < glyph.width; x++) {
      const v = glyph.pixels[y * font.width + x], xx = dx + glyph.left + x, yy = dy + y;
      if (v && xx >= left && xx < right && yy >= top && yy < bottom) rgba.set(palette[v], (yy * box.width + xx) * 4);
    }
  };
  for (const [label, start, right, palette] of header) {
    let x = start;
    for (const char of label) {
      const code = char.charCodeAt(0);
      draw(code, x, 0, palette, start, 0, right, 16);
      x += (font.glyphs.get(code) ?? font.fallback).advance;
    }
  }
  for (const glyph of page.glyphs) draw(glyph.code, box.x + glyph.x, box.y + glyph.y, ink, box.x, box.y, box.x + box.lineWidth, box.clipBottom ?? box.height);
  return { rgba, width: box.width, height: box.height, warnings: [...new Set(warnings)], widths: page.widths };
}

export function renderDescriptionPreview(assets: DescriptionAssets, kind: SummaryDescriptionKind, text: string, name = "") {
  return renderDescriptionBox(assets.font, assets.ink, assets[kind], DESCRIPTION_BOXES[kind], text,
    kind === "ability" ? [["Ability", 8, 64, assets.lightInk], [name, 72, 168, assets.ink]] : undefined);
}

export function renderBagDescriptionPreview(assets: BagDescriptionAssets, text: string) {
  return renderDescriptionBox(assets.font, assets.ink, assets.background, assets.box, text);
}
