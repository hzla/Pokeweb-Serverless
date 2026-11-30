/**
 * The ROM's own graphics as image URLs, drawn once and cached: party/box icons, front sprites, item icons, type and
 * category plates, and gender signs. Anything the ROM can't draw comes back undefined and the page shows text instead.
 */
import { categoryIconImage, genderIconImage, statusIconImage, typeIconImage } from "../pokeweb/gen5UiImages";
import { readItemSprite } from "../pokeweb/itemSpriteModel";
import { getPokemonIconThumbnail, getPokemonSpriteImage, resolvePokemonSpriteId, type RgbaImageData } from "../pokeweb/pokemonSpriteModel";
import type { RomContext } from "../pokeweb/save/romContext";

/** ROM species 650 is the Egg. */
export const EGG_SPECIES = 650;

const cache = new Map<string, string | undefined>();

function toUrl(image: RgbaImageData | undefined): string | undefined {
  if (!image || !image.width || !image.height) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
  return canvas.toDataURL("image/png");
}

function cached(key: string, draw: () => RgbaImageData | undefined): string | undefined {
  if (cache.has(key)) return cache.get(key);
  let url: string | undefined;
  try { url = toUrl(draw()); } catch { url = undefined; }
  cache.set(key, url);
  return url;
}

export function clearImageCache(): void { cache.clear(); }

export function pokemonIcon(rom: RomContext, species: number, form: number, egg = false): string | undefined {
  const id = egg ? EGG_SPECIES : species;
  return cached(`icon:${id}:${egg ? 0 : form}`, () => getPokemonIconThumbnail(rom.project, id, egg ? 0 : form));
}

export function pokemonSprite(rom: RomContext, species: number, form: number, female: boolean, shiny: boolean): string | undefined {
  return cached(`front:${species}:${form}:${female}:${shiny}`, () => {
    const id = resolvePokemonSpriteId(rom.project, species, form);
    for (const gender of female ? ["female", "male"] as const : ["male", "female"] as const) {
      try {
        const image = getPokemonSpriteImage(rom.project, id, { kind: "sprite", side: "front", gender }, shiny ? "shiny" : "normal");
        if (image.pixels.some((value, index) => index % 4 === 3 && value > 0)) return image;
      } catch { /* the other gender's artwork */ }
    }
    return undefined;
  });
}

/** Moves an image's drawn pixels to the middle of the same canvas (item icons are drawn from the top left). */
function centered(image: RgbaImageData): RgbaImageData {
  const { width, height, pixels } = image;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!pixels[(y * width + x) * 4 + 3]) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) return image;
  const dx = Math.floor((width - (right - left + 1)) / 2) - left, dy = Math.floor((height - (bottom - top + 1)) / 2) - top;
  if (!dx && !dy) return image;
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    const from = (y * width + x) * 4, to = ((y + dy) * width + (x + dx)) * 4;
    out.set(pixels.subarray(from, from + 4), to);
  }
  return { width, height, pixels: out };
}

export function itemIcon(rom: RomContext, item: number): string | undefined {
  if (!item) return undefined;
  return cached(`item:${item}`, () => centered(readItemSprite(rom.project, rom.project.originalRomBytes!, item)));
}

export function typeIcon(rom: RomContext, type: number): string | undefined {
  return cached(`type:${type}`, () => typeIconImage(rom.project, type));
}

export function categoryIcon(rom: RomContext, category: number): string | undefined {
  return cached(`cat:${category}`, () => categoryIconImage(rom.project, category));
}

export function genderIcon(rom: RomContext, female: boolean): string | undefined {
  return cached(`sex:${female}`, () => genderIconImage(rom.project, female ? "female" : "male"));
}

/** Status icons: 0 Pokérus, 1 paralysis, 2 freeze, 3 sleep, 4 poison, 5 burn, 6 fainted, 7 bad poison. */
export function statusIcon(rom: RomContext, icon: number): string | undefined {
  return cached(`status:${icon}`, () => statusIconImage(rom.project, icon));
}
