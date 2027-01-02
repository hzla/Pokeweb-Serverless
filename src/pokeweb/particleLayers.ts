import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";

// One point billboard per layer. The descriptor lives in its inactive volume,
// orientation, spin and directional fields. No pointers or extra SPL records.
// 'tide' remains the editor's property name for previously saved archives.
export const TIDE_TAG = 0x4f475100;
export const LAYER_TAG = 0x4f600000;
export const LAYER_NAMES = ["Spinning disc", "Expanding ring", "Twin flare", "Formation", "Filaments",
  "Linked beams", "Gather", "Pulsing sphere", "Sphere surface", "Fountain", "Ripples", "Flash sequence",
  "Contact rings", "Beam trails", "Beam sparks", "Anchor"] as const;
export const LEGACY_LAYERS = 13;
export const TIDE_LAYERS = LAYER_NAMES.slice(0,LEGACY_LAYERS);
export const isLayerTag = (tag: number) => (tag & 0xfff00000) === LAYER_TAG ||
  (tag >= TIDE_TAG && tag < TIDE_TAG + LEGACY_LAYERS);

export type Tide = {
  kind: "tide";
  layer: number;
  clock: boolean;
  defender: boolean;
  shape: number;
  order: number;
  foreground: number;
  after: number;
  offset: number;
  stride: number;
  start: number;
  end: number;
  fire: number;
  stop: number;
  keyA: number;
  keyB: number;
  rise: number;
  fade: number;
  sites: number;
  segments: number;
  travel: number;
  stagger: number;
  inner: number;
  outer: number;
  radius: number;
  size: number;
  sweep: number;
  arc: number;
  turns: number;
  phase: number;
};

// Starter curves in display ticks. A and B are the behavior's two control
// points. Brush indices refer only to the bundled texture library.
export const styles = [
  // start, end, in, out, A, B, brush, count, alpha, draw priority
  [0,181,24,15,196,11,0,2,16,10],
  [15,179,18,11,18,162,1,2,29,9],
  [8,179,18,10,12,153,3,2,31,7],
  [39,230,20,13,160,204,2,7,31,4],
  [34,231,23,10,43,201,4,35,26,5],
  [178,231,2,9,201,28,11,42,31,8],
  [13,231,11,15,49,61,5,13,31,6],
  [252,323,22,25,252,298,6,1,30,12],
  [257,358,23,32,252,298,7,36,31,3],
  [184,345,11,36,213,42,8,27,31,2],
  [184,364,22,35,213,60,9,7,25,11],
  [183,302,3,12,201,258,3,2,31,1],
  [183,269,4,20,22,14,10,7,31,0],
  [178,231,2,9,201,28,4,35,26,7],
  [178,231,3,14,52,12,5,13,31,6],
  [0,364,1,1,0,0,5,1,0,31],
] as const;

export function layerStyle(layer: number): Tide {
  if (!Number.isInteger(layer) || !styles[layer]) throw new Error("Unknown guided behavior.");
  const [start,end,rise,fade,keyA,keyB,,,,order] = styles[layer];
  const defender = (layer >= 7 && layer <= 12) || layer === 15;
  return { kind: "tide", layer, clock: false, defender, shape: 0, order,
    foreground: layer === 0 ? 1 : 0,
    after: layer === 4 ? 1 : layer === 6 ? 2 : 0, offset: 0, stride: 0,
    start,end,rise,fade,keyA,keyB, fire: 178, stop: 225, sites: 7, segments: 6, travel: 6, stagger: 1,
    inner: 13, outer: 19, radius: defender ? 43 : 33, size: 64, sweep: 0, arc: 0, turns: 1.25, phase: 0 };
}

const words = ["start","end","fire","stop","keyA","keyB"] as const;
const octets = {rise:32,fade:33,sites:52,segments:53,travel:54,stagger:55,inner:56,outer:57,radius:58,size:59,sweep:73,phase:79} as const;

function check(t: Tide) {
  const checks = [[t.layer,0,15],[t.order,0,31],[t.foreground,0,1],[t.after,0,2],[t.shape,0,3],[t.offset,0,48],[t.stride,0,48],
    [t.arc,-128,127],[t.turns*4,-128,127],[t.sites,1,48],[t.segments,1,48],[t.travel,1,255],
    [t.rise,1,255],[t.fade,1,255],[t.end,t.start+1,4095],[t.stop,t.fire+1,4095],
    ...words.map(k => [t[k],0,4095]), ...Object.keys(octets).map(k => [Number(t[k as keyof Tide]),0,255])];
  if (checks.some(([v,min,max]) => !Number.isInteger(v) || v < min || v > max))
    throw new Error("Invalid guided timing, path or layer settings.");
}

export function readTide(h: Uint8Array): Tide | undefined {
  if (h.length < 88) return;
  const tag = readU32(h,84);
  if (!isLayerTag(tag)) return;
  const legacy = tag >= TIDE_TAG && tag < TIDE_TAG + LEGACY_LAYERS;
  const t = layerStyle(legacy ? tag - TIDE_TAG : tag & 15);
  t.arc = h[77] << 24 >> 24;
  t.turns = (h[78] << 24 >> 24) / 4;
  if (legacy) {
    t.clock = t.layer === 7;
    t.stride = 183 % 49;
    t.offset = [8,10,5,6,20,12,7,0,13,0,1,27,29][t.layer];
    t.radius = h[58]; t.size = h[59]; t.phase = h[79];
  } else {
    t.clock = !!(tag & 16);
    t.shape = tag >> 5 & 3;
    t.defender = !!(tag & 128);
    t.offset = tag >> 8 & 63;
    t.stride = tag >> 14 & 63;
    t.order = h[74] & 31;
    t.after = (h[74] >> 5) & 3;
    t.foreground = h[74] >> 7;
    words.forEach((k,i) => t[k] = readU16(h,20+i*2));
    for (const [key,at] of Object.entries(octets)) t[key as keyof typeof octets] = h[at];
  }
  check(t);
  return t;
}

export function writeTide(h: Uint8Array, t: Tide) {
  check(t);
  words.forEach((k,i) => writeU16(h,20+i*2,t[k]));
  for (const [key,at] of Object.entries(octets)) h[at] = t[key as keyof typeof octets];
  h[74] = t.order | t.after << 5 | t.foreground << 7;
  h[77] = t.arc;
  h[78] = t.turns*4;
  writeU32(h,84,LAYER_TAG | t.layer | (+t.clock << 4) | t.shape << 5 | (+t.defender << 7) | t.offset << 8 | t.stride << 14);
}
