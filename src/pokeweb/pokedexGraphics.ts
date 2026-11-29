import { layoutBw2Dialogue, parseBw2DialogueFont, type DialogueFont } from "./bw2DialoguePreview";
import { ensureGen5RomBytes, gen5RomArchive } from "./gen5UiImages";
import { parseNitroBackground, parseNitroPalette, renderNitroBackgroundImage, type NitroPaletteData } from "./nitroBg";
import type { RgbaImageData } from "./pokemonSpriteModel";
import type { ProjectState } from "./projectStore";
import { cleanDisplayText } from "./text";
import { getTextBank } from "./textModel";

/**
 * The Black 2 / White 2 Pokédex drawn from the ROM's own graphics (a/1/5/7, ARCID_ZUKAN_GRA), so the editor's list and
 * entry preview look the way an edit will look in the game. Nothing is bundled: a ROM without these files, or a BW1
 * ROM, gets the editor's own theme instead.
 *
 * List (ov299, zknlist_*.c): each row is a 192 × 24 screen (68 caught, 69 seen, 70 unseen) on characters 60, in palette
 * file 49. Rows use palette 1; the cursor row blinks between palettes 2 and 3. A row's text window starts 88 px in: the
 * number at 0 and the name at 28, 4 px down, in colours 14 (letter) and 15 (shadow) of the row's palette. The icon is
 * centred on the row's hexagon, at (48, 8). The rows scroll over screen 64 (characters 58): a red grid.
 *
 * Entry (ov296 zukan_info.c in the detail mode of ov298): screens 32 (back) and 41 (front) on characters 26 with
 * palette file 9, and the caught mark (characters 26 read as a bitmap, 32 × 24 from (8, 0)) at (96, 32). The detail
 * view scrolls everything up 24 px and its touch bar covers the last 24 rows, which leaves the 256 × 168 shown here.
 * In screen pixels: the sprite is centred at (50, 48), the type icons at (168, 60) and (208, 60), the footprint at
 * (120, 64). Text is font 0 of a/0/2/3 in its palette 5. The name window (128, 8, 120 × 40) has the number at (8, 5),
 * the name at (48, 5) and the category centred 22 px down, in colours 1 and 2; the size window (144, 72, 104 × 40) has
 * HT and WT at (0, 4) and (0, 20) with their values right-aligned to 101 and 102; the entry window (16, 112, 224 × 56)
 * prints the entry at (2, 5) in colours 15 and 2.
 */

export type DexRgb = readonly [number, number, number];
export type DexListArt = {
  /** The caught row, cropped to its drawing (x 32–184 of the 192 × 24 row), in the normal, hovered and cursor colours. */
  rows: { normal: RgbaImageData; hover: RgbaImageData; selected: RgbaImageData };
  /** One 8 × 8 cell of the red grid behind the list. */
  ground: RgbaImageData;
  text: { letter: DexRgb; shadow: DexRgb; selectedLetter: DexRgb; selectedShadow: DexRgb };
};
export type DexScreenAssets = {
  list: DexListArt;
  background: Uint8ClampedArray;
  font: DialogueFont;
  ink: NitroPaletteData;
  labels: { height: string; weight: string };
};
export type DexInfoEntry = {
  number: string;
  name: string;
  category: string;
  height: string;
  weight: string;
  description: string;
  sprite?: { image: RgbaImageData; mirror: boolean; scale: number };
  types: RgbaImageData[];
  footprint?: RgbaImageData;
};

export const DEX_ROW = { left: 32, width: 152, height: 24, iconX: 48, iconY: 8, numberX: 88, nameX: 116, textY: 4 } as const;
export const DEX_SCREEN = { width: 256, height: 168 } as const;
const SCROLL = 24;
const ENTRY = { x: 16, y: 112, width: 224, height: 56, textX: 2, textY: 5, lines: 3 } as const;
const NAME = { x: 128, y: 8, width: 120, height: 40 } as const;
const SIZE = { x: 144, y: 72, width: 104, height: 40 } as const;

export function decodeDexScreenAssets(zukan: readonly Uint8Array[], fonts: readonly Uint8Array[], labels = { height: "HT", weight: "WT" }): DexScreenAssets {
  const need = (index: number, files: readonly Uint8Array[] = zukan) => {
    const file = files[index];
    if (!file) throw new Error("The ROM is missing Pokédex graphics.");
    return file;
  };
  const listPalette = need(49);
  const row = parseNitroBackground(68, need(68), need(60), listPalette, { transparentIndexZero: true });
  const colors = row.indexed.palette;
  // Colour 16 × p + i of the list palette file is colour i of palette p.
  const withRowPalette = (palette: number) => colors.map((color, index) => (index >= 16 && index < 32 ? colors[palette * 16 + index - 16] ?? color : color));
  const cropRow = (rgba: Uint8ClampedArray) => crop({ width: row.width, height: row.height, pixels: rgba }, DEX_ROW.left, 0, DEX_ROW.width, DEX_ROW.height);
  const ground = parseNitroBackground(64, need(64), need(58), listPalette);
  const rgb = (palette: number, index: number): DexRgb => {
    const [r, g, b] = colors[palette * 16 + index] ?? [255, 255, 255];
    return [r, g, b];
  };

  const backing = parseNitroBackground(32, need(32), need(26), need(9));
  const front = parseNitroBackground(41, need(41), need(26), need(9), { transparentIndexZero: true });
  if ([row, ground, backing, front].some((image) => image.warnings.length) || backing.width !== 256 || backing.height < DEX_SCREEN.height + SCROLL) {
    throw new Error("Unsupported Pokédex graphics.");
  }
  const screen = new Uint8ClampedArray(backing.rgba);
  over(screen, backing.width, front.rgba, front.width, front.height, 0, 0);
  // The caught mark, from the characters laid out as a 256-px-wide bitmap, drawn in palette 0.
  const tiles = front.indexed.tilePixels, palette = front.indexed.palette;
  const mark = new Uint8ClampedArray(32 * 24 * 4);
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 32; x++) {
      const sx = 8 + x, value = tiles[(y >> 3) * 32 + (sx >> 3)]?.[(y & 7) * 8 + (sx & 7)] ?? 0;
      if (value) mark.set([...palette[value]!.slice(0, 3), 255], (y * 32 + x) * 4);
    }
  }
  over(screen, backing.width, mark, 32, 24, 96, 32);
  const background = crop({ width: backing.width, height: backing.height, pixels: screen }, 0, SCROLL, DEX_SCREEN.width, DEX_SCREEN.height).pixels;

  return {
    list: {
      rows: { normal: cropRow(row.rgba), hover: cropRow(renderNitroBackgroundImage(row, withRowPalette(2))), selected: cropRow(renderNitroBackgroundImage(row, withRowPalette(3))) },
      ground: crop({ width: ground.width, height: ground.height, pixels: ground.rgba }, 0, 104, 8, 8),
      text: { letter: rgb(1, 14), shadow: rgb(1, 15), selectedLetter: rgb(3, 14), selectedShadow: rgb(3, 15) },
    },
    background,
    font: parseBw2DialogueFont(need(0, fonts)),
    ink: parseNitroPalette(need(5, fonts)),
    labels,
  };
}

const cache = new WeakMap<ProjectState, Promise<DexScreenAssets | undefined>>();

/** The project's Pokédex graphics and font (BW2 only), or undefined when the ROM can't provide them. */
export function loadDexScreenAssets(project: ProjectState): Promise<DexScreenAssets | undefined> {
  let loading = cache.get(project);
  if (!loading) {
    loading = (async () => {
      if (project.session.baseRom !== "BW2" || !(await ensureGen5RomBytes(project))) return undefined;
      try {
        // The Pokédex's labels (system text 441): 10 is HT, 11 is WT.
        const bank = project.narcs.message_texts ? getTextBank(project, "message_texts", 441) : [];
        const label = (entry: number, fallback: string) => {
          const text = cleanDisplayText(bank[entry]?.[1] ?? "").trim();
          return text && text.length <= 4 ? text : fallback;
        };
        return decodeDexScreenAssets(gen5RomArchive(project, "a/1/5/7"), gen5RomArchive(project, "a/0/2/3"), { height: label(10, "HT"), weight: label(11, "WT") });
      } catch (error) {
        console.debug("The ROM's Pokédex graphics are unavailable:", error);
        return undefined;
      }
    })();
    cache.set(project, loading);
  }
  return loading;
}

/** The entry page as the game draws it (256 × 168), with notes on text that won't fit its window. */
export function renderDexInfoScreen(assets: DexScreenAssets, entry: DexInfoEntry): { width: number; height: number; rgba: Uint8ClampedArray; warnings: string[] } {
  const { width, height } = DEX_SCREEN;
  const rgba = new Uint8ClampedArray(assets.background);
  const warnings: string[] = [];

  if (entry.sprite) {
    const { image, mirror, scale } = entry.sprite;
    const w = image.width * scale, h = image.height * scale;
    blit(rgba, width, height, image, Math.round(50 - w / 2), Math.round(48 - h / 2), scale, mirror);
  }
  entry.types.slice(0, 2).forEach((icon, index) => blit(rgba, width, height, icon, (index ? 208 : 168) - (icon.width >> 1), 60 - (icon.height >> 1)));
  if (entry.footprint) blit(rgba, width, height, entry.footprint, 120 - (entry.footprint.width >> 1), 64 - (entry.footprint.height >> 1));

  const label: [number, number] = [1, 2];
  const line = (text: string) => {
    const page = layoutBw2Dialogue(text, assets.font).pages[0];
    return { glyphs: page?.glyphs.filter((glyph) => glyph.y === 0) ?? [], width: page?.widths[0] ?? 0 };
  };
  const print = (glyphs: { code: number; x: number; y: number }[], window: { x: number; y: number; width: number; height: number }, x: number, y: number, [letter, shadow]: [number, number]) => {
    const colors = [undefined, assets.ink[letter], assets.ink[shadow], undefined];
    for (const placed of glyphs) {
      const glyph = assets.font.glyphs.get(placed.code) ?? assets.font.fallback;
      for (let gy = 0; gy < assets.font.height; gy++) {
        for (let gx = 0; gx < glyph.width; gx++) {
          const color = colors[glyph.pixels[gy * assets.font.width + gx]!];
          const px = x + placed.x + glyph.left + gx, py = y + placed.y + gy;
          if (!color || px < 0 || py < 0 || px >= window.width || py >= window.height) continue;
          rgba.set([color[0], color[1], color[2], 255], ((window.y + py) * width + window.x + px) * 4);
        }
      }
    }
  };

  const number = line(entry.number), name = line(entry.name), category = line(entry.category);
  print(number.glyphs, NAME, 8, 5, label);
  print(name.glyphs, NAME, 48, 5, label);
  if (name.width > NAME.width - 48) warnings.push(`The name is ${name.width} px wide; ${NAME.width - 48} px fit.`);
  print(category.glyphs, NAME, (NAME.width - category.width) >> 1, 22, label);
  if (category.width > NAME.width) warnings.push(`The category is ${category.width} px wide; ${NAME.width} px fit.`);

  for (const [text, value, y, right] of [[assets.labels.height, entry.height, 4, 101], [assets.labels.weight, entry.weight, 20, 102]] as const) {
    const key = line(text), shown = line(value);
    print(key.glyphs, SIZE, 0, y, label);
    print(shown.glyphs, SIZE, right - shown.width, y, label);
    if (shown.width && right - shown.width < key.width + 2) warnings.push(`The ${y === 4 ? "height" : "weight"} runs into its ${text} label.`);
  }

  const layout = layoutBw2Dialogue(entry.description, assets.font);
  const page = layout.pages[0];
  if (page) {
    print(page.glyphs, ENTRY, ENTRY.textX, ENTRY.textY, [15, 2]);
    page.widths.forEach((lineWidth, row) => {
      if (row < ENTRY.lines && lineWidth > ENTRY.width - ENTRY.textX) warnings.push(`Entry line ${row + 1} is ${lineWidth} px wide; ${ENTRY.width - ENTRY.textX} px fit.`);
    });
    let lines = page.widths.length;
    while (lines > 0 && !page.widths[lines - 1]) lines--;
    if (lines > ENTRY.lines) warnings.push(`The entry has ${lines} lines; the box shows ${ENTRY.lines}.`);
  }
  if (layout.pages.length > 1) warnings.push("The entry box has one page; text after a page break isn't shown.");
  return { width, height, rgba, warnings };
}

function crop(image: RgbaImageData, x: number, y: number, width: number, height: number): RgbaImageData {
  if (x < 0 || y < 0 || x + width > image.width || y + height > image.height) throw new Error("Pokédex graphics are smaller than expected.");
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    pixels.set(image.pixels.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, pixels };
}

function over(target: Uint8ClampedArray, targetWidth: number, source: Uint8ClampedArray, width: number, height: number, left: number, top: number): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      if (source[from + 3]) target.set(source.subarray(from, from + 4), ((top + y) * targetWidth + left + x) * 4);
    }
  }
}

/** Draw an image with whole-pixel scaling, optionally mirrored, clipped to the screen; transparent pixels are skipped. */
function blit(target: Uint8ClampedArray, width: number, height: number, image: RgbaImageData, left: number, top: number, scale = 1, mirror = false): void {
  for (let y = 0; y < image.height * scale; y++) {
    const ty = top + y;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < image.width * scale; x++) {
      const tx = left + x;
      if (tx < 0 || tx >= width) continue;
      const sx = Math.floor(x / scale), sy = Math.floor(y / scale);
      const from = (sy * image.width + (mirror ? image.width - 1 - sx : sx)) * 4;
      if (image.pixels[from + 3]! > 0) target.set([image.pixels[from]!, image.pixels[from + 1]!, image.pixels[from + 2]!, 255], (ty * width + tx) * 4);
    }
  }
}
