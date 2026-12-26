// Run from the repository root with vite-node. Units below are 30 fps storyboard frames.
import fracture from "./fractures.json";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive, type SpaResource, type SpaTexture } from "../../../src/pokeweb/nitroSpa";
import { compileMoveAnimation, decompileMoveAnimationBytes } from "../../../src/pokeweb/moveAnimationModel";
import type { ProjectState } from "../../../src/pokeweb/projectStore";

const folder = "src/assets/mega/";
const legacy = unzipSync(readFileSync(folder + "megaContent.zip"));
const donor = parseSpaArchive(legacy["animation/spa_767.bin"]);
const model = donor.resources[1];
const banks = [765, 767, 770, 771, 783].map(id => ({
  id, resources: [] as SpaResource[], textures: [] as SpaTexture[],
}));
type Bank = typeof banks[number];
const [light, shell, orbit, flash, crest] = banks;
const white = 0xffffff;
const pink = 0xff42cc;
const dark = 0x301047;
type Pixel = number | [number, number];
function paint(bank: Bank, w: number, h: number, sample: (x: number, y: number) => Pixel, format = 1) {
  const rgba = new Uint8ClampedArray(4 * w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const value = sample((2 * i + 1) / w - 1, (2 * j + 1) / h - 1);
    const [rgb, a] = typeof value === "number" ? [value, 1] : value;
    rgba.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, a * 255], 4 * (j * w + i));
  }
  const index = bank.textures.length;
  bank.textures.push({ ...donor.textures[0], index, width: w, height: h, format, rgba, sourceChanged: true });
  return index;
}
function scale(start: number, mid: number, end: number, curveIn = .25, curveOut = .65, loop = false) {
  return { start, mid, end, curveIn, curveOut, loop };
}
function fade(start: number, mid: number, end: number, curveIn = .25, curveOut = .65, loop = false) {
  return { ...scale(start, mid, end, curveIn, curveOut, loop), randomRange: 0 };
}
// In singles the first wide frame precedes SPL emission by 17 game ticks.
const setupTicks = 17;
function emit(bank: Bank, textureIndex: number, start: number, end: number, baseScale: number, options: Partial<SpaResource> = {}) {
  // Convert from the study timebase to BW2's 60 Hz particle ticks. Offset the
  // projected centre slightly toward the right so the last push clears the edge.
  const [x, y, z] = options.emitterBasePos ?? [0, cy, 0];
  const firstTick = max(setupTicks, start * 2);
  bank.resources.push({
    ...model, index: bank.resources.length, scaleAnim: undefined, colorAnim: undefined, alphaAnim: undefined,
    textureIndex, baseScale, startDelayFrames: firstTick - setupTicks, particleLifeFrames: end * 2 - firstTick,
    loopFrames: 20, ...options, emitterBasePos: [x + (bank === flash ? 0 : .29), y, z]
  });
}
const pulse = scale(1, 1.023, 1, .28, .37, true);

const { min, max, hypot, cos, sin, abs } = Math;
const clamp = (t: number) => max(0, min(1, t));
const none: Pixel = [0, 0];
function distance(x: number, y: number, points: number[][]) {
  let result = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [u, v] = points[i - 1], dx = points[i][0] - u, dy = points[i][1] - v;
    const t = clamp(((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy));
    result = min(result, hypot(x - u - t * dx, y - v - t * dy));
  }
  return result;
}
// Perspective billboard size and lift are in native world units.
const R = 2.30, cy = .59;
function face(state: number) {
  const lines = fracture.lines.filter(line => line.stage < state);
  return paint(shell, 64, 64, (x, y) => {
    const r = hypot(x, y);
    if (r > .976) return none;
    if (state === 0) {
      const light = .4 * x + .62 * y + .83 * Math.sqrt(1 - r * r);
      if (r > .94) return light < -.1 ? 0xff87ee : 0xffddfa;
      if (light < -.22) return 0xe359eb;
      if (light < .04) return 0xff85e8;
      if (light < .32) return 0xffadef;
      if (light < .74) return 0xffb5f2;
      return light < .99 ? 0xffc9f5 : 0xffdbfa;
    }
    const phase = state - 1;
    // The shaded faces carry only the coloured spill. SPL segments add a
    // sharp white core in screen pixels, even on the smaller far battler.
    let spill = 0;
    for (const line of lines) {
      const width = (line.stage === 1 ? .056 : .033) * (1 + .31 * (phase - line.stage));
      spill = max(spill, 1 - distance(x, y, line.points) / width);
    }
    if (spill > .78) return 0xffcbff;
    if (spill > .49) return 0xff73fb;
    if (spill > .25) return phase === 1 ? 0xbe5fdb : 0xee36ef;
    if (spill > .06) return phase === 1 ? 0x9f50bb : 0xac27d6;
    const z = Math.sqrt(1 - r * r);
    const top = .27 * x - .77 * y + .49 * z;
    const shade = clamp(top * .65 + .38 - (x < -.6 + .18 * y ? .115 : 0));
    const light = Math.round(shade * 12);
    if (r > .944) return y < -.32 ? 0xe8c2ff : x < -.15 ? 0x873596 : 0xd87de5;
    if (hypot((x - .12) * .46, y + .83 + .04 * x) < .063) return 0xc293e9;
    if (x > .32 && x < .76 && abs(y + 1.09 - .55 * x) < .022) return 0xbaffff;
    return (35 + light * 9) * 65536 + (11 + light * 6) * 256 + (49 + light * 11);
  });
}

const pearl = face(0);
emit(shell, pearl, 48, 56, R, { alphaAnim: fade(.04, 1, 1, .88, .94), scaleAnim: scale(.97, 1, 1, .84, .95) });
emit(shell, pearl, 55, 89, R, {
  scaleAnim: pulse,
  colorAnim: { start: [1, 1, 1], end: [.44, .125, .53], curveIn: 0, curvePeak: .55, curveOut: .96, randomStartColor: false, loop: false, interpolate: true }
});
// SPL pauses during the sprite refresh. Anchor the new particles to the
// same asset clock as the last shell frame, including that short pause.
const pop = fracture.burst - fracture.refreshTicks / 2;
const faces = [1, 2, 3, 4].map(face);
emit(shell, faces[0], fracture.start, pop, R, {
  ...guided(16, 1), texAnim: { textures: faces, textureCount: 4, step: .25, randomizeInit: true, loop: false }
});

const glow = paint(light, 32, 32, (x, y) => [pink, clamp(1 - hypot(x, y)) ** 1.4], 6);
const star = paint(light, 16, 16, (x, y) => {
  const v = abs(x * y) * 12 + .76 * hypot(x, y);
  return [v < .42 ? white : 0xffb2fc, clamp(1.4 - v)];
}, 6);
const rim = paint(shell, 64, 64, (x, y) => [pink, clamp(1 - abs(hypot(x, y) - .73) * 4) ** 1.7], 6);
emit(shell, rim, 35, fracture.start, 1.32 * R, {
  emitterBasePos: [0, cy, -.12], scaleAnim: pulse, alphaAnim: fade(.38, .89, .38, .3, .36, true)
});
emit(shell, rim, fracture.start, pop, 1.32 * R, guided(17, 1));
function spin(initAngle: number, speed: number) {
  return { hasRotation: true, initAngle, minRotation: speed, maxRotation: speed };
}
// Broken bright faces turn around a common centre. Each strip is clipped against
// the same sphere. Stagger the gaps so that corners overlap as the shell seals.
// The unused last header word identifies just these one-shot SPL resources.
// Their billboards retain the normal Emit placement and manager lifetime.
function guided(kind: number, count: number): Partial<SpaResource> {
  const rawHeader = model.rawHeader!.slice();
  new DataView(rawHeader.buffer).setUint32(84, 0x4d47a100 | kind, true);
  return { rawHeader, emissionCount: count, scaleAnimDir: 1, baseAlpha: 0 };
}

const facets = [
  [[0,.48],[.23,.02],[.19,-.21],[.4,-.25],[.43,-.49],[.69,-.42],[1,-.68],[.84,-.26],[.96,-.18],[.76,.18],[.82,.24],[.56,.42],[.43,.26],[.17,.5],[.33,.18]],
  [[0,-.05],[.16,-.24],[.38,-.2],[.29,-.49],[.68,-.39],[.87,-.57],[.80,-.28],[1,-.22],[.73,.39],[.59,.32],[.39,.69],[.47,.38],[.19,.32],[.29,.14]],
  [[.02,.31],[.19,-.14],[.32,-.2],[.43,-.55],[.59,-.37],[.78,-.6],[.72,-.37],[1,-.37],[.86,.1],[.87,.38],[.61,.28],[.43,.56],[.45,.38],[.27,.51],[.35,.27]]
];
function inside(x: number, y: number, points: number[][]) {
  let hit = false, [u, v] = points.at(-1)!;
  for (const [a, b] of points) {
    if ((y < b) !== (y < v) && x < a + (u - a) * (y - b) / (v - b)) hit = !hit;
    u = a; v = b;
  }
  return hit;
}
const pieces = facets.map((points, j) => [0, 1, 2, 3].map(part => paint(orbit, 16, 16, (local, y) => {
  const u = (part + (local + 1) / 2) / 4, x = 2 * u - 1, v = y * .8 - .12 * x * x;
  if (!inside(u, v, points)) return none;
  if (distance(u, v, points) < .039 || v + .33 * x < -.09) return white;
  if (v + .27 * x < .07 || (u < .36 && v > .28)) return 0xffb6fb;
  return [0xff27b9, 0xf343f8, 0xfe54c1][j];
})));
for (let i = 0; i < 6; i++) {
  const textures = pieces[i % 3];
  emit(orbit, textures[0], 10, 58, .2, {
    ...guided(i, 4 * [3, 3, 2, 3, 2, 3][i]),
    texAnim: { textures, textureCount: 4, step: .25, randomizeInit: true, loop: false }
  });
}

const strokes = [0, 1].map(j => paint(orbit, 32, 16, (x, y) => {
  const d = y + .16 * x + .15 * x * x;
  const w = .92 - .53 * abs(x) + (x < -.46 ? -.19 : x > .34 ? .06 : 0);
  if (abs(d) > w || (x < -.22 && d > .18 && d < .36)) return none;
  if (d < -.45 * w) return j ? white : 0xff8deb;
  if (d > .62 * w) return j ? pink : 0x480057;
  return j ? 0xef36bb : 0x9d0985;
}));
for (let i = 0; i < 4; i++) {
  const start = 56 + (i % 2) * 3;
  const motion = i === 1 ? guided(15, 48) : guided(6 + i, i >= 2 ? 12 : 26);
  emit(orbit, strokes[i >> 1], start, start + 28, .2, motion);
}
// Reusable brush tips. The runtime places these on a rotating sphere.
// No texture contains a full highlight path or a frame of the effect.
const dabs = [0, 1, 2, 3].map(j => paint(shell, 32, 16, (x, y) => {
  const z = y + (j & 1 ? -.16 : .14) * x + .13 * x * x;
  const d = Math.abs(z) + .66 * x * x;
  const split = x < -.26 && z > .17 && z < .3 - .24 * x;
  const opacity = clamp((1 - d) * 4.4) * clamp((1 - abs(x)) * 5) * (split ? .27 : 1);
  if (j >= 2) return [j === 2 ? 0xff82df : 0xf47ceb, opacity * .76];
  if (d > .85) return [0xffcbf6, opacity];
  if (j === 1 && x > .4 && z < -.19) return [0xfff6fd, opacity];
  return [d > .69 ? 0xfff1ff : white, opacity];
}));
const paintIndex = shell.resources.length;
emit(shell, dabs[0], 48, 89, .2, {
  ...guided(13, 128), texAnim: { textures: dabs, textureCount: 4, step: .25, randomizeInit: true, loop: false }
});
emit(light, star, 21, 90, .04, guided(11, 45));

const ground = paint(orbit, 32, 16, (x, y) => {
  const d = abs(y + .1 * x);
  if (d > 1 - .35 * x * x) return none;
  return [d < .33 ? 0xffeeff : d < .64 ? 0xff82e6 : pink, clamp(2 - d * 1.8)];
});
emit(orbit, ground, 10, 168, .1, guided(26, 30));

// A stream of small inward glints and a low pool of light.
emit(light, glow, 10, 165, 1.15, { aspectRatio: 3.2, emitterBasePos: [0, cy - 2.18, -.17], alphaAnim: fade(.1, .55, 0, .18, .87) });
emit(light, star, 10, 19, .33, { scaleAnim: scale(.9, 1, .05), emitterBasePos: [0, cy, 1] });
emit(light, star, 14, 55, 1.65, { scaleAnim: scale(.05, .27, 1, .39, .45), alphaAnim: fade(1, 1, 0, .2, .84), emitterBasePos: [0, cy, .73] });
emit(light, glow, 22, 55, 2.04, { alphaAnim: fade(.1, .88, 0, .72, .85), emitterBasePos: [0, cy, .51] });
emit(light, star, 0, 63, .17, {
  emissionType: 1, radius: 4.8, initVelPosAmplifier: -.095, airResistance: 1,
  emitterLifeFrames: 45, emissionIntervalFrames: 2, particleLifeFrames: 42, alphaAnim: fade(0, 1, 0, .14, .6),
  variance: { baseScale: .55, lifeTime: .12, initVel: .1 }, ...spin(.1, .025)
});
emit(light, glow, 3, 79, 3.2, { alphaAnim: fade(0, .78, 0, .44, .76) });
function burst(bank: Bank, kind: number, count: number, texture: number, duration: number, aspectRatio = 1) {
  emit(bank, texture, pop, pop + duration / 2, .1, { ...guided(kind, count), aspectRatio });
}
// A soft white centre blooms into hot pink at the edges. The orthographic
// layer covers both platforms even when the transforming battler is far away.
const wash = paint(flash, 64, 64, (x, y) => {
  const t = clamp((hypot(x, y) - .24) * 1.84);
  return 0xff00ff + (Math.round(255 - 152 * t) << 8);
});
emit(flash, wash, pop - .5, pop + 16, 7.25, { ...guided(33, 1), baseAlpha: 1, alphaAnim: fade(.62, 1, 0, .04, .17) });
// Leave the middle open. The battle sprite itself supplies pure white
// during the hold, then regains its own palette under this moving halo.
const halo = paint(light, 64, 64, (x, y) => {
  const r = hypot(x, y);
  const angle = Math.atan2(y, x);
  const falloff = clamp(1 - r);
  const wisps = .76 + .16 * sin(angle * 5 + r * 3) + .08 * sin(angle * 11 - r * 7);
  const a = clamp((r - .16) * 4.4) * falloff ** 1.55 * wisps;
  return [r < .29 ? 0xffd6ff : r < .46 ? 0xff83fe : r < .61 ? 0xff29ea : 0xd513ed, a];
}, 6);
const flare = paint(light, 32, 32, (x, y) => {
  const r = hypot(x, y);
  return [r < .42 ? white : r < .59 ? 0xffd8ff : 0xff5cef, clamp((1 - r) * 1.87) ** 2];
}, 6);
const brush = paint(light, 32, 16, (x, y) => {
  const v = y + .13 * x * x - .06 * x;
  const d = abs(v) + .34 * x * x;
  const alpha = clamp((1 - d) * 3) * clamp(2.4 * (1 - abs(x)));
  if (x < -.28 && v > .05 && v < .08 - .17 * x) return none;
  const edge = v < -.31 && x > .17 ? 0xfff6ff : v < 0 ? 0xff92f6 : 0xfa31cc;
  return [d < .26 ? white : d < .46 ? 0xffd8ff : edge, alpha];
});
const flake = paint(light, 16, 16, (x, y) => {
  const u = x + .29 * y;
  if (abs(u) + abs(y) * .66 > .69 || y < -.72 - .26 * x || u < -.46 + y * .27) return none;
  return u < -.23 ? 0xff74ef : y < -.14 - .72 * x ? white : u > .29 ? 0xafecff : 0xffbcf9;
});
const silk = paint(shell, 32, 16, (x, y) => {
  const d = abs(y);
  const core = y < 0 ? 0xbaffff : 0xffbcfb;
  return [d < .36 ? white : d < .57 ? core : 0xfe42e8, clamp(1.52 - 1.68 * d) * clamp(3 * (1 - abs(x)))];
}, 6);
burst(light, 30, 21, flake, 82);
burst(light, 28, 44, brush, 36, 2);
burst(light, 27, 1, flare, 23);
burst(light, 31, 1, halo, 114);
burst(shell, 32, 42, silk, 124, 2);
const comet = paint(shell, 32, 32, (x, y) => {
  const r = hypot(x, y), d = min(r, abs(x * y) * 7 + r * .54);
  return [d < .19 ? white : d < .28 ? 0xdfffff : r < .51 ? 0xffbff9 : 0xff31fa,
    max(clamp((.37 - d) * 6), clamp(1 - r) ** 2)];
}, 6);
burst(shell, 34, 2, comet, 124);

emit(light, star, 79, 148, .145, {
  emissionType: 1, radius: 2.62, emissionIntervalFrames: 4, emitterLifeFrames: 106,
  particleLifeFrames: 31, initVelPosAmplifier: .013, airResistance: 1, alphaAnim: fade(0, 1, 0, .18, .36), ...spin(0, .035)
});

// The emblem is a small texture animation on one particle.
const emblem = parseSpaArchive(new Uint8Array(readFileSync("runtime/mega-evolution/content/megasymbol.spa")));
for (const tex of emblem.textures) {
  paint(crest, 32, 32, (x, y) => {
    const p = (Math.floor((1 + y) * 32) * 64 + Math.floor((1 + x) * 32)) * 4;
    return [tex.rgba[p] * 65536 + tex.rgba[p + 1] * 256 + tex.rgba[p + 2], tex.rgba[p + 3] / 255];
  }, 6);
}
emit(crest, 0, 175, 231, 1.01, {
  emitterBasePos: [.28, 3.23, .24], scaleAnim: scale(.26, 1, .82, .19, .81),
  alphaAnim: fade(.15, 1, 0, .12, .78), texAnim: { ...emblem.resources[0].texAnim!, textures: [0, 1, 2, 3, 4, 4, 5, 6], step: .13, loop: false }
});

// Emit the foreground accents first. SPL renders a manager in reverse order.
function fractureLayer(kind: number, count: number, texture: number, aspectRatio = 1) {
  emit(crest, texture, fracture.start, pop, .1, { ...guided(kind, count), aspectRatio });
}
const whiteCore = paint(crest, 16, 16, (x, y) => {
  const d = abs(y);
  return [d < .31 ? white : d < .5 ? 0xffd8ff : 0xff6ef5, clamp((1 - d) * 1.68)];
});
const splinter = paint(crest, 16, 16, (x, y) => {
  if (abs(x) + abs(y + .25 * x) * .8 > .83 || x - y > .8) return none;
  return y < -.38 + x * .34 ? 0xffceff : y < -.02 - .32 * x ? 0xaf6dd6 : x < .16 ? 0x542768 : 0x291236;
});
const twinkle = paint(crest, 16, 16, (x, y) => {
  const d = abs(x * y) * 11 + .68 * hypot(x, y);
  return [d < .45 ? white : 0xffa2fc, clamp((1 - d) * 1.7)];
});
const shaft = paint(crest, 64, 16, (x, y) => {
  const u = (x + 1) * .5, d = abs(y) / (.08 + u);
  return [d < .14 ? white : d < .38 ? 0xff9fff : 0xdd4cff, clamp((1 - d) * 1.4) * (1 - u) ** .8];
}, 6);
const bloom = paint(crest, 32, 32, (x, y) => {
  const r = hypot(x, y);
  return [r < .22 ? 0xffcbff : r < .52 ? 0xff68ef : 0xfc27ed, clamp(1 - r) ** 1.35];
}, 6);
const hot = paint(crest, 64, 64, (x, y) => {
  const r = hypot(x, y);
  if (r > .976) return none;
  const d = hypot(x + .08, y + .1);
  return d < .46 ? white : d < .67 ? 0xfff3ff : d < .92 ? 0xffdefe : 0xffb2fa;
});
// A brief hot filament at the second break and small reflections which
// skim the curved stone while the main joint is widening.
const filament = paint(crest, 32, 64, (x, y) => {
  const d = distance(x, y, [[.14,-1],[-.37,-.36],[-.14,-.42],[-.46,.11],[.36,.56],[.16,.57],[.82,1]]);
  const w = .04 + .14 * (1 - abs(y));
  return [d < w * .32 ? white : d < w * .6 ? 0xffe9a8 : 0xff768e, clamp(1 - d / w) * clamp((1 - abs(y)) * 5)];
});
const glint = paint(crest, 32, 16, (x, y) => {
  const d = abs(x * y) * 7 + .9 * hypot(x, y);
  return [d < .32 ? white : d < .6 ? 0xa5fffb : 0x49d6ed, clamp((1 - d) * 1.5)];
}, 6);
fractureLayer(24, 2, filament);
fractureLayer(25, 4, glint);
fractureLayer(21, 12, twinkle);
fractureLayer(22, 21, splinter);
fractureLayer(19, fracture.lines.reduce((n, line) => n + line.points.length - 1, 0), whiteCore, 4);
fractureLayer(20, 8, shaft, 6);
fractureLayer(23, 4, bloom);
fractureLayer(18, 1, hot);

const dust = paint(crest, 16, 16, (x, y) => {
  const r = hypot(x, y), d = min(r, abs(x * y) * 6 + .5 * r);
  if (d < .27) return white;
  return [r < .36 ? 0xffedff : r < .58 ? 0xff96f7 : 0xff2acc, clamp(1.27 - 1.45 * r) ** 1.65];
}, 6);
burst(crest, 29, 76, dust, 156);

// Translate eye and aim together so the projection used by the guided
// billboards doesn't change. X/Z are the stock BW2 shell anchors in view
// position order A..F, alternating near and far. Work 17 is the attacker's
// live view position, which follows switches and shifts in triples.
function openingCamera(): string[] {
  const wide = "AdjustCamera DIRECT, 36864, 31130, 86016, 0, 8806, 0, 1, 0, 0";
  const lines = [wide];
  // Branch displacements are in bytes from the end of the instruction.
  const bytes = (params: number) => 2 + 4 * params;
  const shot = bytes(10) + bytes(1); // AdjustCamera and jump to the common tail
  let remaining = bytes(10);
  function addRule(rule: number, anchors: [number, number][]) {
    for (let i = anchors.length - 1; i >= 0; --i) {
      const [x, z] = anchors[i];
      const far = i % 2 === 1;
      const dx = Math.round((x - (far ? -0.55 : 1.6)) * 4096);
      const dz = Math.round((z - (far ? -2.25 : 4.7)) * 4096);
      lines.unshift(
        `CheckMoveuser SEQUENCE_WORK, NOT_EQUAL, ${i + 2}, ${shot}`,
        `AdjustCamera INTERPOLATION, ${36864 + dx}, 31130, ${86016 + dz}, ${dx}, 8806, ${dz}, 18, 0, 0`,
        `CheckMoveUserElse ${remaining}`,
      );
      remaining += bytes(4) + shot;
    }
    lines.unshift(`CheckMoveuser RULE, NOT_EQUAL, ${rule}, ${anchors.length * (bytes(4) + shot)}`);
    remaining += bytes(4);
  }
  addRule(2, [[-3.71, 7.3125], [4.79, -11.6875], [1.04, 5.0625], [1.028, -8.6875], [5.478, 6.5], [-4.097, -11.6875]]);
  addRule(1, [[-1.397, 6.6875], [2.715, -10.0625], [2.79, 7.9375], [-1.91, -11.25]]);
  return lines;
}

const files: Record<string, Uint8Array> = {};
const script = [
  "ToggleHUD GAUGE_DRAW_OFF, GAUGE_ALL",
  "LetCMDsFinish CAMERA",
  // Execute the entire selection in one VM tick. Pan while the banks load.
  "AudioContainer CONTINUE", ...openingCamera(), "AudioContainer SUSPEND",
  "ChangeBackgroundColor 2, 0, 3, 2, 3, 0, 6",
];
for (const bank of banks) {
  const bytes = serializeSpaArchive({ ...donor, ...bank });
  const workspace = getGen5BattleSpaWorkspaceBytes(bytes);
  // Conservative upper bound even if every parent stays alive until cleanup.
  const parents = bank.resources.reduce((total, r) =>
    total + Math.ceil(r.emitterLifeFrames / r.emissionIntervalFrames) * Math.ceil(r.emissionCount), 0);
  console.log(bank.id, bank.resources.length, bank.textures.length, bytes.length, workspace);
  if (workspace > 18432 || bank.resources.length > 24 || parents > 200 || bank.resources.some(r => r.childResource)) throw new Error("Particle bank exceeds native manager capacity");
  files[`animation/spa_${bank.id}.bin`] = bytes;
  script.push("LoadSPA " + bank.id);
}
// Keep the original sound cues. Start every manager together and let SPA delays
// schedule the layers, independent of sprite and field palette transitions.
const sounds = decompileMoveAnimationBytes(legacy["animation/script.bin"]).split("\n").filter(s => /^(PlaySound|AdjustSound)/.test(s));
script.push("AudioContainer CONTINUE", ...sounds.slice(0, 8));
// SPL draws the last emitter first. Spawn the paint before the pearl
// so translucent highlights blend over the shell throughout the fade.
for (const bank of banks) {
  const order = bank.resources.map(r => r.index);
  if (bank === shell) order.unshift(...order.splice(paintIndex, 1));
  for (const index of order) {
    script.push(bank === flash
      ? `EmitOrtho ${bank.id}, ${index}, ATTACKER, NONE, 0, 2px, 0, 1x, 1x, 1x, 1x`
      : `Emit ${bank.id}, ${index}, ATTACKER, NONE, 2px, 0, 0, 1x, 1x, 1x, 1x`);
  }
}
script.push("AudioContainer SUSPEND",
  // The visibility command sets vanish (1 = hidden). Reassert after the runtime refresh.
  "Wait 12", "ChangeSpriteColor ATTACKER, 0, 11, 2, 31, 6, 22",
  "Wait 32", "ChangeSpriteColor ATTACKER, 9, 16, 2, 31, 29, 31",
  "Wait 46", "ToggleSpriteVisibility ATTACKER, 1", "Wait 71", sounds[8], "Wait 47", sounds[8],
  "ToggleSpriteVisibility ATTACKER, 1", "Wait 32",
  "ChangeSpriteColor ATTACKER, 16, 16, 0, 31, 31, 31", "Wait 22", sounds[9], "Wait 3", "ToggleSpriteVisibility ATTACKER, 0", "Wait 4",
  "ChangeBackgroundColor 2, 16, 0, 3, 31, 12, 29", "Wait 9",
  "ChangeSpriteColor ATTACKER, 16, 0, 0, 31, 31, 31",
  // Cry pitch adds to the wave playback rate (32768 at unity). Drop about one semitone.
  "PlayPokemonCry ATTACKER, -1840, 127, 0, 0, NORMAL, 16", "Wait 156",
  "MoveCamera INTERPOLATION, INIT, 28, 0, 0", "LetCMDsFinish ALL", "ToggleHUD GAUGE_DRAW_ON, GAUGE_ALL", "TerminateMoveScript");
files["animation/script.bin"] = compileMoveAnimation({} as ProjectState, 0, script.join("\n"));
const archive = zipSync(files, { mtime: new Date(2020, 0, 1), level: 9 });
writeFileSync(folder + "megaAnimationBW2.zip", archive);
const manifest = { revision: 6, revealFrame: 198, zipSha256: createHash("sha256").update(archive).digest("hex") };
writeFileSync("src/assets/data/megaAnimationBW2.json", JSON.stringify(manifest, null, 2) + "\n");
