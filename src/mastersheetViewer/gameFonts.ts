import { parseBw2DialogueFont } from "../pokeweb/bw2DialoguePreview";
import { ensureGen5RomBytes, gen5RomArchive } from "../pokeweb/gen5UiImages";
import { buildPixelTtf, emboldenGlyph, type PixelGlyph } from "../pokeweb/pixelFontTtf";
import type { ProjectState } from "../pokeweb/projectStore";
import { GAME_FONTS } from "../../packages/mastersheet/src/assetKeys";

/**
 * The game's own fonts, read from the ROM (a/0/2/3) and turned into TrueType files: the main text font, and the small
 * one the game uses for numbers and labels. One glyph pixel is one CSS pixel at 16px, so text sizes are whole
 * multiples of 16px. Each font gets a bold, made the way pixel fonts usually are, by thickening every stroke a pixel
 * to the right. Only the letter's ink is used: the game's drop shadow is left to CSS.
 *
 * The mastersheet viewer gets the files by asset key (GAME_FONTS in assetKeys.ts) and installs them itself
 * (themeAssets.ts); the Pokédex editor installs them with installGameFonts.
 */

export const GAME_FONT_PIXELS_PER_EM = 16;

const built = new WeakMap<ProjectState, Promise<Map<string, ArrayBuffer>>>();

/** The four font files by asset key; empty when the ROM's fonts can't be read. */
export function gameFontFiles(project: ProjectState): Promise<Map<string, ArrayBuffer>> {
  let files = built.get(project);
  if (!files) {
    files = buildFontFiles(project);
    built.set(project, files);
  }
  return files;
}

/**
 * The font files for text that's known beforehand (an exported sheet): Latin letters, digits and punctuation, and
 * whatever else is in `text`. Of the fonts' 5,064 letters 4,730 are Japanese, which is nearly all of their 4.3 MB.
 */
export function gameFontFilesFor(project: ProjectState, text: string): Promise<Map<string, ArrayBuffer>> {
  const used = new Set([...text].map((letter) => letter.codePointAt(0)!));
  return buildFontFiles(project, (code) => code < 0x250 || (code >= 0x2000 && code < 0x2070) || used.has(code));
}

async function buildFontFiles(project: ProjectState, keep: (code: number) => boolean = () => true): Promise<Map<string, ArrayBuffer>> {
  const out = new Map<string, ArrayBuffer>();
  try {
    if (!(await ensureGen5RomBytes(project))) return out;
    const archive = gen5RomArchive(project, "a/0/2/3");
    // Each font file is read once, for its regular and its bold.
    const read = new Map<number, { glyphs: PixelGlyph[]; height: number }>();
    for (const face of GAME_FONTS) {
      let font = read.get(face.file);
      if (!font) {
        const bytes = archive[face.file];
        if (!bytes) return new Map();
        const parsed = parseBw2DialogueFont(bytes);
        const glyphs: PixelGlyph[] = [];
        for (const [code, glyph] of parsed.glyphs) {
          if (!keep(code)) continue;
          const pixels = new Uint8Array(glyph.width * parsed.height);
          for (let y = 0; y < parsed.height; y++) {
            for (let x = 0; x < glyph.width; x++) pixels[y * glyph.width + x] = glyph.pixels[y * parsed.width + x] === 1 ? 1 : 0;
          }
          glyphs.push({ code, advance: glyph.advance, left: glyph.left, width: glyph.width, height: parsed.height, pixels });
        }
        font = { glyphs, height: parsed.height };
        read.set(face.file, font);
      }
      const ascent = baselineOf(font.glyphs, font.height);
      const spec = { family: face.family, ascent, descent: font.height - ascent, pixelsPerEm: GAME_FONT_PIXELS_PER_EM };
      out.set(face.key, face.bold
        ? buildPixelTtf({ ...spec, style: "Bold", bold: true, glyphs: font.glyphs.map(emboldenGlyph) })
        : buildPixelTtf({ ...spec, style: "Regular", glyphs: font.glyphs }));
    }
  } catch (error) {
    console.warn("The game's fonts couldn't be read.", error);
    return new Map();
  }
  return out;
}

let installed: Promise<boolean> | undefined;

/** Adds the fonts to the page as "Gen5 Text" and "Gen5 Small" (the Pokédex editor). False when they can't be read. */
export function installGameFonts(project: ProjectState): Promise<boolean> {
  installed ??= (async () => {
    try {
      const files = await gameFontFiles(project);
      if (files.size !== GAME_FONTS.length) return false;
      const faces = GAME_FONTS.map((font) => new FontFace(font.family, files.get(font.key)!, { weight: font.weight }));
      await Promise.all(faces.map((face) => face.load()));
      for (const face of faces) document.fonts.add(face);
      return true;
    } catch (error) {
      console.warn("The game's fonts couldn't be read; the viewer keeps its own.", error);
      return false;
    }
  })();
  return installed;
}

/** The baseline sits under capital H's lowest ink. */
function baselineOf(glyphs: readonly PixelGlyph[], height: number): number {
  const h = glyphs.find((glyph) => glyph.code === 0x48);
  if (!h) return height - 3;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < h.width; x++) if (h.pixels[y * h.width + x]) return y + 1;
  }
  return height - 3;
}
