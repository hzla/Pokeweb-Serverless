import { readU16, writeU16 } from "../nds/binary";
import { decodeTexture, type readNitroResources } from "./map3dModel";

/**
 * The water brush's shore art, made from the game's own. On grass it must look like the game's: only the plain grass
 * around the water is cleared, for the map's own to show through, and the darker border and waterline stay as they are.
 * On other ground the border's darker grass becomes a shadow of the same strength, so it darkens whatever is there. A
 * pond's bank loses its grass lip off grass and takes the colour of the ground it is dug in.
 */
type Bank = ReturnType<typeof readNitroResources>;
type Texture = Bank["textures"][number];
type Rgb = [number, number, number];

/** The names the brush's versions go under, so an area's own copy of the art is never mistaken for them. */
export const SHORE_TEXTURES: Readonly<Record<string, string>> = { mizutama01: "w3_puddle", sp_o11m: "w3_marsh", sp_o11m2: "w3_marshc", gake1_1: "w_bank" };
/** The version for ground other than grass. */
export const bareShore = (name: string) => `${name}b`;
/** Shore materials of earlier versions of the brush, which the next stroke replaces. */
export const isOldShore = (name: string) => /^(mizutama01|sp_o11m2?|w2?_(puddle|marshc?))(_s\d)?$/.test(name);

/**
 * Whether the map's ground lies under a texel, as far as mapWater.ts leaves it there (SHORE), in the texture's own
 * layout. `plain` is how bright, against the brightest, the grass around the border is. `colors` is how many the
 * texture's format can hold and `shift` where a texel's opacity starts. `outline` is for art whose waterline is frayed
 * by grass blades: without grass it is drawn as one dark line between `out` and `in` texels into the water.
 */
type Shore = { onGround: (x: number, y: number) => boolean; plain: number; shift: number; colors: number; outline?: { depth: (x: number, y: number) => number; out: number; in: number; wrap?: boolean } };
const SHORES: Readonly<Record<string, Shore>> = {
  mizutama01: { onGround: (x, y) => (x >= 16 ? 31 - x : Math.min(x, y, 31 - y)) < 5, plain: 0.93, shift: 3, colors: 8 },
  sp_o11m: { onGround: (_, y) => y < 5, plain: 0.85, shift: 5, colors: 32, outline: { depth: (_, y) => y, out: 3, in: 4, wrap: true } },
  sp_o11m2: { onGround: (x, y) => x + y < 20, plain: 0.8, shift: 5, colors: 32, outline: { depth: (x, y) => x + y, out: 17, in: 19 } },
};
export const isShoreTexture = (name: string) => name in SHORES;

/** How dark the ground is right at the water, where there is no grass to shade. */
const SHADOW = 0.25;
const isGreen = (r: number, g: number, b: number) => g - b > 40 && g > r;
const grey = ([r, g, b]: ArrayLike<number> & Iterable<number>) => r * 0.3 + g * 0.59 + b * 0.11;
const bgr = (color: readonly number[]) => color.reduce((out, value, c) => out | (Math.max(0, Math.min(31, Math.round(value * 31 / 255))) << (c * 5)), 0);

const shores = new WeakMap<Bank, Map<string, Bank>>();
/**
 * A pack holding `source`'s shore art without its land. `local` is the colour of grass where it goes: grass shades are
 * matched to it when the art comes from elsewhere, and turned to shadow when it isn't green (snow) or `bare` is set.
 */
export function shoreBank(donor: Bank, source: string, sky: Rgb, { bare = false, local }: { bare?: boolean; local?: Rgb } = {}): Bank {
  const known = shores.get(donor) ?? new Map<string, Bank>();
  shores.set(donor, known);
  const shadowed = bare || Boolean(local && !isGrassTone(local)), tint = shadowed ? undefined : local;
  const name = bare ? bareShore(SHORE_TEXTURES[source]) : SHORE_TEXTURES[source], key = [name, shadowed, tint?.map(Math.round), sky.map(Math.round)].join("|");
  let shore = known.get(key);
  if (shore) return shore;
  const texture = donor.textures.find(entry => entry.name === source)!, palette = donor.palettes.find(entry => entry.name === `${source}_pl`)!;
  const { data, colors } = clearShore(decodeTexture(texture, palette)!.rgba, texture.params.width(), SHORES[source], sky, shadowed, tint);
  const block = new Uint8Array(SHORES[source].colors * 2);
  colors.forEach((color, i) => writeU16(block, i * 2, color));
  shore = { ...donor, textures: [...donor.textures, { ...texture, params: texture.params, name, data1: data }], palettes: [...donor.palettes, { ...palette, name: `${name}_pl`, block, offset: 0 }] };
  known.set(key, shore);
  return shore;
}

/** Clear the plain grass out of a shore texture's decoded texels, and encode what is left. */
export function clearShore(rgba: Uint8Array, width: number, { onGround, plain: plainness, shift, colors: limit, outline }: Shore, sky: Rgb, shadowed: boolean, tint?: Rgb) {
  const count = rgba.length / 4, data = new Uint8Array(count), colors: number[] = [], top = (1 << (8 - shift)) - 1;
  const texel = (i: number) => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]] as Rgb;
  const put = (i: number, color: readonly number[], alpha: number) => {
    const value = bgr(color);
    let index = colors.indexOf(value);
    if (index < 0) {
      if (colors.length < limit) index = colors.push(value) - 1;
      else index = colors.map((other, k) => [Math.abs((other & 31) - (value & 31)) + Math.abs(((other >> 5) & 31) - ((value >> 5) & 31)) + Math.abs((other >> 10) - (value >> 10)), k]).sort((a, b) => a[0] - b[0])[0][1];
    }
    data[i] = index | (Math.max(1, Math.round(alpha * top)) << shift);
  };
  const land = [...data.keys()].filter(i => rgba[i * 4 + 3] === 255 && isGreen(...texel(i)));
  // Plain grass: the brighter shades. What is clearly darker belongs to the border.
  const brightest = Math.max(...land.map(i => grey(texel(i)))), plain = land.filter(i => grey(texel(i)) > brightest * plainness);
  const base = [0, 1, 2].map(c => plain.reduce((sum, i) => sum + texel(i)[c], 0) / Math.max(1, plain.length)) as Rgb, border = new Set(land);
  for (const i of plain) border.delete(i);
  // The most solid water: what the rim's own opaque highlights are drawn in where there is no grass for them to go with.
  const water = [...data.keys()].filter(i => rgba[i * 4 + 3] < 255), solid = Math.max(...water.map(i => rgba[i * 4 + 3])), rim = texel(water.find(i => rgba[i * 4 + 3] === solid)!);
  const touchesWater = (i: number) => [i % width ? i - 1 : -1, i % width < width - 1 ? i + 1 : -1, i - width, i + width].some(near => near >= 0 && near < count && rgba[near * 4 + 3] < 255);
  if (shadowed && outline) {
    const wet = (i: number) => { const depth = outline.depth(i % width, Math.floor(i / width)); return depth >= outline.in || (depth >= outline.out && rgba[i * 4 + 3] < 255); };
    const shore = (i: number) => [[-1, 0], [1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1]].some(([dx, dy]) => {
      const x = outline.wrap ? (i % width + dx + width) % width : i % width + dx, y = Math.floor(i / width) + dy;
      return x >= 0 && x < width && y >= 0 && y * width < count && wet(y * width + x);
    });
    for (let i = 0; i < count; i++) {
      const alpha = rgba[i * 4 + 3] / 255;
      if (!wet(i)) { if (shore(i)) put(i, [0, 0, 0], SHADOW); }
      else if (alpha === 1 || onGround(i % width, Math.floor(i / width))) put(i, rim, 1);
      else put(i, texel(i), alpha);
    }
    return { data, colors };
  }
  for (let i = 0; i < count; i++) {
    const color = texel(i), alpha = rgba[i * 4 + 3] / 255, ground = onGround(i % width, Math.floor(i / width));
    if (border.has(i)) {
      if (shadowed && ground) put(i, [0, 0, 0], 1 - grey(color) / grey(base));
      else put(i, tint ? color.map((value, c) => value * tint[c] / base[c]) : color, 1);
    } else if (isGreen(...color) && alpha === 1) continue;
    else if (shadowed && alpha === 1) {
      if (touchesWater(i) || !ground) put(i, color[1] > color[2] ? rim : color, 1);
      else put(i, [0, 0, 0], SHADOW);
    }
    // Over ground, water shows the mean sky it would have had beneath it.
    else if (alpha < 1 && ground) put(i, color.map((value, c) => value * alpha + sky[c] * (1 - alpha)), 1);
    else put(i, color, alpha);
  }
  return { data, colors };
}

// ---------- The ground's colour ----------

export const floorKey = (texture?: string, palette?: string) => `${texture ?? ""}|${palette ?? ""}`;
const tones = new WeakMap<Bank, Map<string, Rgb | undefined>>();
/** A ground texture's mean colour in a pack; undefined when the pack lacks it or it is see-through (a shadow, a decal). */
export function floorTone(bank: Bank, key: string): Rgb | undefined {
  let known = tones.get(bank);
  if (!known) tones.set(bank, known = new Map());
  if (known.has(key)) return known.get(key);
  const [name, paletteName] = key.split("|"), texture = bank.textures.find(entry => entry.name === name);
  const image = texture && decodeTexture(texture, bank.palettes.find(entry => entry.name === paletteName));
  let tone: Rgb | undefined;
  if (image) {
    const sum = [0, 0, 0], count = image.rgba.length / 4;
    let solid = 0;
    for (let i = 0; i < image.rgba.length; i += 4) if (image.rgba[i + 3] === 255) { solid++; for (let c = 0; c < 3; c++) sum[c] += image.rgba[i + c]; }
    if (solid > count * 0.95) tone = sum.map(value => value / solid) as Rgb;
  }
  known.set(key, tone);
  return tone;
}
/** Green ground: the game's grass and the lawns painted like it. */
export const isGrassTone = ([r, g, b]: Rgb) => g > r * 1.03 && g > b * 1.25;

// ---------- Bare banks ----------

/** A material and palette name for a ground's bank, short enough for a brush prefix. */
export function bankName(ground: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < ground.length; i++) hash = Math.imul(hash ^ ground.charCodeAt(i), 0x01000193) >>> 0;
  return `wb${hash.toString(16).padStart(8, "0")}`;
}

const DARKEST = 0.45, LIGHTEST = 0.86;
/** The pond's bank with its grass lip turned to earth, and a palette running through darker shades of the ground. */
export function bareBank(donor: Bank, paletteName: string, tone: Rgb = [150, 125, 80]): Bank {
  const texture = donor.textures.find(entry => entry.name === "gake1_1")!, palette = donor.palettes.find(entry => entry.name === "gake1_1_pl")!;
  const image = decodeTexture(texture, palette)!, width = texture.params.width(), height = texture.params.height();
  const data = texture.data1.slice(), color = (i: number) => image.rgba.subarray(i * 4, i * 4 + 4);
  const texel = (i: number) => (texture.data1[i >> 1] >> ((i & 1) * 4)) & 15;
  const grassy = (i: number) => { const [r, g, b] = color(i); return g > r && g - b > 20; };
  const light = (i: number) => { const [r, g, b] = color(i); return r * 0.3 + g * 0.59 + b * 0.11; };
  const earth = new Map<number, number>();
  for (let i = 0; i < width * height; i++) if (!grassy(i)) earth.set(texel(i), light(i));
  for (let i = 0; i < width * height; i++) {
    let from = i;
    while (from < width * height && !earth.has(texel(from))) from += width;
    const value = from < width * height ? texel(from) : [...earth.keys()][0];
    data[i >> 1] = (data[i >> 1] & ~(15 << ((i & 1) * 4))) | (value << ((i & 1) * 4));
  }
  const low = Math.min(...earth.values()), high = Math.max(...earth.values());
  const block = palette.block.slice(palette.offset, palette.offset + 32);
  for (let index = 0; index * 2 + 1 < block.length; index++) {
    const shade = DARKEST + (LIGHTEST - DARKEST) * Math.max(0, Math.min(1, ((earth.get(index) ?? low) - low) / (high - low || 1)));
    writeU16(block, index * 2, tone.reduce((out, channel, c) => out | (Math.min(31, Math.round(channel * shade * 31 / 255)) << (c * 5)), readU16(block, index * 2) & 0x8000));
  }
  return { ...donor, textures: [...donor.textures, { ...texture, params: texture.params, name: SHORE_TEXTURES.gake1_1, data1: data }], palettes: [...donor.palettes, { ...palette, name: paletteName, block, offset: 0 }] };
}
