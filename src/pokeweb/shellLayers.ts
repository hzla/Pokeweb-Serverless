import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import type { SpaArchive, SpaResource } from "./nitroSpa";

// The slot identifies a brush in the picker. Only the low byte dispatches
// motion in the DLL. A native layer keeps all of its SPL curves and fields.
export const SHELL_TAG = 0x53480000;
export const NATIVE = 255;
export const BANKS = ["Light", "Surface", "Orbits", "Screen", "Accents"];
export const PHASES = ["Charge", "Assembly", "Seal", "Fracture", "Burst", "Reveal"];
const catalog: [number, number, string][][] = [
  [[11,0,"Rising sparks"],[NATIVE,0,"Pool of light"],[NATIVE,0,"Ignition"],[NATIVE,0,"Growing star"],
   [NATIVE,0,"Core light"],[NATIVE,0,"Converging sparks"],[NATIVE,0,"Aura"],[30,4,"Tumbling flakes"],
   [28,4,"Peeling ribbons"],[27,4,"Expanding flash"],[31,5,"Afterglow"],[NATIVE,2,"Drifting stars"]],
  [[NATIVE,2,"Closing shell"],[NATIVE,2,"Darkening shell"],[16,3,"Pressure shell"],[NATIVE,2,"Pulsing rim"],
   [17,3,"Pressure rim"],[13,2,"Surface paint"],[32,5,"Climbing trails"],[34,5,"Comet heads"]],
  [[0,1,"Plates · base"],[1,1,"Plates · lower"],[2,1,"Plates · waist"],[3,1,"Plates · middle"],
   [4,1,"Plates · upper"],[5,1,"Plates · crown"],[6,2,"Open brush orbit"],[15,2,"Closed brush orbit"],
   [8,2,"Rising streak"],[9,2,"Falling streak"],[26,1,"Ground orbit"]],
  [[33,4,"Screen wash"]],
  [[NATIVE,5,"Animated crest"],[24,3,"Lightning"],[25,3,"Reflections"],[21,3,"Impact sparks"],
   [22,3,"Splinters"],[19,3,"Fissures"],[20,3,"Light leaks"],[23,3,"Joint glow"],[18,3,"Hot core"],[29,4,"Floating glitter"]],
];
export const SHELL_STYLES = catalog.flatMap((group,bank) =>
  group.map(([kind,phase,name],source) => ({bank,source,kind,phase,name})));
export const shellStyle = (r: SpaResource) => SHELL_STYLES[r.shell!.slot];
export const shellSlots = (phase: number) => SHELL_STYLES.flatMap((s,i) => s.phase===phase ? [i] : []);
export const isShellTag = (tag: number) => (tag & 0xffff0000) === SHELL_TAG;
export const isPressure = (kind: number) => kind >= 16 && kind <= 26;

const words = ["first","second","push","burst","lead","skip"] as const;
const bytes = {period:32,pulse:33,kick:52,spread:53,size:54,speed:55,opacity:56,phase:57,tilt:58,
  growth1:59,growth2:73,growth3:74} as const;

export function shellDefaults(slot: number) {
  if (!Number.isInteger(slot) || !SHELL_STYLES[slot]) throw new Error("Unknown shell layer.");
  return {slot, defender:false, first:24, second:79, push:103, burst:131, lead:146, skip:0,
    period:20,pulse:64,kick:64,spread:64,size:64,speed:64,opacity:31,phase:0,tilt:0,growth1:64,growth2:64,growth3:64};
}
export type ShellLayer = ReturnType<typeof shellDefaults>;
export type ShellField = typeof words[number] | keyof typeof bytes;

function check(layer: ShellLayer) {
  if (!SHELL_STYLES[layer.slot]) throw new Error("Unknown shell brush.");
  for (const key of [...words,...Object.keys(bytes) as (keyof typeof bytes)[]]) {
    const n = layer[key];
    if (!Number.isInteger(n) || n < 0 || n > (key in bytes ? 255 : 4095)) throw new Error("Invalid shell setting.");
  }
  if (!layer.speed || !layer.period || layer.opacity>31 || !layer.first || layer.first>=layer.second ||
      layer.second>=layer.push || layer.push>=layer.burst) throw new Error("Keep the two hits, final push and burst in order.");
}

export function readShell(h: Uint8Array): ShellLayer | undefined {
  const tag=readU32(h,84);
  if (!isShellTag(tag)) return;
  const t=shellDefaults((tag>>>8)&127);
  t.defender=!!(tag & 0x8000);
  const kind=SHELL_STYLES[t.slot].kind;
  if ((tag&255)!==kind) throw new Error("Unrecognized shell motion.");
  if (kind!==NATIVE) {
    words.forEach((k,i)=>t[k]=readU16(h,20+2*i));
    for (const [k,i] of Object.entries(bytes)) t[k as keyof typeof bytes]=h[i];
    check(t);
  }
  return t;
}

export function writeShell(h: Uint8Array,t: ShellLayer) {
  check(t);
  const kind=SHELL_STYLES[t.slot].kind;
  if (kind!==NATIVE) {
    words.forEach((k,i)=>writeU16(h,20+2*i,t[k]));
    for (const [k,i] of Object.entries(bytes)) h[i]=t[k as keyof typeof bytes];
  }
  writeU32(h,84,SHELL_TAG | (+t.defender << 15) | t.slot << 8 | kind);
}

export function shellCapacity(bank: SpaArchive) {
  // Count the entire train even when its oldest parents retire early.
  const particles=bank.resources.reduce((total,r)=>total+Math.ceil(r.emissionCount)*
    Math.ceil(r.emitterLifeFrames/Math.max(1,r.emissionIntervalFrames)),0);
  return {emitters:bank.resources.length,particles};
}

export function shellLimit(kind:number) {
  // Fixed point lists are bounded by the number of curve samples in the
  // shared geometry. Native emitters use the original SPL limits.
  return [12,12,8,12,8,12,26,26,12,12,6,128,30,128,30,48,1,1,1,40,8,21,21,4,2,4,30,1,44,128,128,1,42,1,2][kind] ?? 1;
}

export function validateShell(bank: SpaArchive) {
  if (!bank.resources.some(r=>r.shell)) return;
  const {emitters,particles}=shellCapacity(bank);
  if (emitters>24 || particles>200) throw new Error(`Bank needs ${emitters}/24 emitters and ${particles}/200 particles.`);
  for (const r of bank.resources) {
    if (r.childResource || !r.emitterLifeFrames || !r.particleLifeFrames || !bank.textures[r.textureIndex])
      throw new Error("Choose a texture and a finite parent burst.");
    if (!r.shell) continue;
    check(r.shell);
    const {kind}=shellStyle(r);
    if (kind===NATIVE) continue;
    if (r.emissionCount>shellLimit(kind)) throw new Error("Too many particles for this motion.");
    if (r.orbit || r.tide || r.drawType || r.emissionType || r.hasRotation || r.randomInitAngle ||
        r.behaviors.length || r.emitterLifeFrames!==1 || r.emissionCount<1 || !Number.isInteger(r.emissionCount))
      throw new Error("Shell motion requires a single point-billboard burst.");
    if ((kind<=5 || kind===13 || kind===16) && (r.texAnim?.textureCount!==4 ||
        r.texAnim.textures.slice(0,4).some(i=>!bank.textures[i]))) throw new Error("This motion needs four valid textures.");
  }
}
