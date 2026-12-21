import { NativeFont, type Image } from "../customUi/assets";
import { readAscii, readU16, writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { NitroReader } from "./nitroAnimation";
import { compileNitroAnimatedModel } from "./nitroAnimatedModel";
import { ensure } from "./nitroResourceWriter";
import type { ProjectState } from "./projectStore";
import type { VsModel, VsArt } from "./vsBanners";
import { indexVsImage, resizeVsImage, type VsTexture } from "./vsBannerArt";

export function loadVsScenes(project: ProjectState, model: VsModel) {
  const load = (id: number) => new NARC(getRomFileBytes(project, model.rom, id), { fileData: "view" }).files;
  const id = (path: string) => model.rom.fileId(path);
  const fileId = id(model.sequel ? "a/1/1/6" : "a/1/1/5");
  const archive = new NARC(getRomFileBytes(project, model.rom, fileId), { fileData: "view" });
  const files = archive.files;
  const table = load(id(model.sequel ? "a/1/1/8" : "a/1/1/7"));
  const font = new NativeFont(load(id("a/0/2/3"))[0]);
  function parts(art: VsArt) {
    const row = table[art.scene ?? (model.sequel ? 14 : 13)];
    ensure(row?.length >= 32, "Missing VS scene.");
    return [0, 1].map(i => {
      const modelId = readU16(row, 8 + 2 * i);
      const clips = new Map<string, number>();
      for (let j = 0; j < 4; j++) {
        const n = readU16(row, 16 + i * 8 + j * 2);
        if (n !== 65535 && files[n]) clips.set(readAscii(files[n], 0, 4), n);
      }
      return { modelId, clips };
    });
  }
  const users = model.art.filter(a => !a.player).map(a => ({ art: a, name: a.name, parts: parts(a) }));
  return { archive, fileId, files, parts, font, users };
}
export type VsScenes = ReturnType<typeof loadVsScenes>;

const labels: Record<string, string> = {
  shiten_line: "Streaks", shiten_line02: "Upper streaks", wave: "Wave", ps_line_a: "Plasma streaks", vs_back: "Backdrop",
};

function layers(data: Uint8Array, member: number) {
  const r = new NitroReader(data), base = r.block("BMD0", "TEX0");
  const texStart = base + r.u32(base + 20), texEnd = texStart + 8 * r.u16(base + 12);
  const palStart = base + r.u32(base + 56), palEnd = palStart + 8 * r.u16(base + 48);
  const end = base + r.u32(base + 4);
  ensure(texEnd <= palStart && palEnd <= end, "Invalid VS texture block.");
  const palettes = r.dictionary(base + r.u32(base + 52), 4).map(p => ({ name: p.name, at: palStart + 8 * r.u16(p.offset) }));
  const entries = r.dictionary(base + r.u16(base + 14), 8);
  return entries.flatMap(({ name, offset }) => {
    const label = /^vs_line_a/.test(name) ? "Opponent" : /^vs_line_b/.test(name) ? "Player" : labels[name];
    if (!label) return [];
    const params = r.u32(offset), format = (params >>> 26) & 7;
    const width = 8 << ((params >>> 20) & 7), height = 8 << ((params >>> 23) & 7);
    if (![1, 3, 4].includes(format) || width < 128) return [];
    const start = texStart + 8 * r.u16(offset);
    const size = width * height / (format === 3 ? 2 : 1);
    const palette = palettes.find(p => p.name === name + "_pl");
    ensure(palette && start + size <= texEnd, "Missing VS background texture or palette.");
    const next = Math.min(palEnd, ...palettes.map(p => p.at).filter(v => v > palette.at));
    const capacity = Math.min((next - palette.at) / 2, format === 1 ? 32 : format === 3 ? 16 : 256);
    ensure(capacity >= 2, "Invalid VS palette size.");
    const colors = Array.from({ length: capacity }, (_, i) => r.u16(palette.at + 2 * i));
    const transparent = format !== 1 && !!(params & 0x20000000);
    const pixels = new Uint8Array(width * height), alpha = new Uint8Array(pixels.length);
    for (let i = 0; i < pixels.length; i++) {
      const byte = data[start + (format === 3 ? i >> 1 : i)];
      const index = format === 1 ? byte & 31 : format === 3 ? (byte >> ((i & 1) * 4)) & 15 : byte;
      ensure(index < capacity, "VS background palette index out of range.");
      pixels[i] = index;
      alpha[i] = format === 1 ? Math.round((byte >> 5) * 255 / 7) : transparent && !index ? 0 : 255;
    }
    return [{ member, label, name, format, width, height, start, palette: palette.at, capacity, transparent, texture: { pixels, alpha, width, colors } as VsTexture }];
  });
}
export type VsLayer = ReturnType<typeof layers>[number];

// Show each distinct source model once, even if several trainers share it.
export function vsBackgroundSources(s: VsScenes, target: VsLayer) {
  const seen = new Set([target.member]);
  const sources = new Map<VsArt, VsLayer>();
  for (const { art, parts } of s.users) {
    if (!art.effect || art.effect >= 100) continue;
    for (const { modelId } of parts) {
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      const source = layers(s.files[modelId], modelId).find(l => l.label === target.label);
      if (source) sources.set(art, source);
    }
  }
  return sources;
}

export function importVsBackground(image: Image, layer: VsLayer) {
  return indexVsImage(resizeVsImage(image, layer.width, layer.height), layer.capacity, layer.transparent, layer.format === 1 ? 3 : 0);
}

export function vsScene(s: VsScenes, art: VsArt) {
  const parts = s.parts(art);
  const backgrounds = parts.flatMap(p => layers(s.files[p.modelId], p.modelId));
  const models = parts.map(({ modelId, clips }) => {
    const clip = (type: string) => s.files[clips.get(type) ?? -1];
    return compileNitroAnimatedModel(s.files[modelId], clip("BCA0"), clip("BTA0"), {
      materialBytes: clip("BMA0"), visibilityBytes: clip("BVA0"), patternBytes: clip("BTP0"),
    });
  });
  const frames = Math.max(...models.map(m => m.frameCount));
  const shared = (member: number) => s.users.filter(u => u.parts.some(p => p.modelId === member)).map(u => u.name);
  const scroll = parts[1].clips.get("BTA0");
  return { models, frames, backgrounds, shared, scroll };
}
export type VsScene = ReturnType<typeof vsScene>;

// The shared rival/gym animation has two dense S-translation tracks.
// Preserve every other channel, the dictionary and the original sample widths.
function scrollTracks(data: Uint8Array) {
  const r = new NitroReader(data), block = r.block("BTA0", "SRT0");
  const base = block + r.u32(r.dictionary(block + 8, 4)[0].offset);
  const tracks = r.dictionary(base + 8, 40);
  ensure(r.u16(base + 4) === 111 && tracks.length === 2, "Unknown VS scrolling animation.");
  return ["line01", "line02"].map(name => {
    const track = tracks.find(t => t.name === name);
    ensure(track, "Missing VS scroll track.");
    const info = r.u32(track.offset + 24);
    ensure((info & 0xe000ffff) === 111, "Unsupported VS scroll curve.");
    const step = info & 0x10000000 ? 2 : 4;
    const at = base + r.u32(track.offset + 28);
    r.check(at, step * 111);
    const speed = (step === 2 ? r.s16(at + step) : r.s32(at + step)) / 4096;
    return { at, step, speed };
  });
}
export function vsScrollSpeeds(s: VsScenes, scene: VsScene) {
  if (scene.scroll !== 78) return;
  try { return scrollTracks(s.files[78]).map(t => Math.round(t.speed * 1000) / 10); } catch { return; }
}
export function updateVsScroll(s: VsScenes, speeds: number[]) {
  const out = s.files[78].slice();
  scrollTracks(out).forEach(({ at, step, speed: original }, i) => {
    const speed = speeds[i];
    ensure(Number.isFinite(speed) && Math.abs(speed) <= 50, "Use a speed between −50 and 50.");
    if (speed === Math.round(original * 1000) / 10) return;
    for (let frame = 0; frame < 111; frame++) {
      const value = Math.round(frame * speed / 100 * 4096);
      // Whole texture widths repeat. Wrap only when signed fx16 would overflow.
      if (step === 2) writeU16(out, at + step * frame, value % 32768 & 65535);
      else writeU32(out, at + step * frame, value >>> 0);
    }
  });
  return out;
}

export function saveVsBackground(project: ProjectState, s: VsScenes, layer: VsLayer, texture: VsTexture, scroll?: Uint8Array) {
  const { pixels, colors, alpha } = texture;
  ensure(pixels.length === layer.width * layer.height && colors.length === layer.capacity && alpha?.length === pixels.length &&
    pixels.every(v => v < layer.capacity), "Invalid VS background.");
  const data = s.files[layer.member].slice();
  colors.forEach((v, i) => writeU16(data, layer.palette + 2 * i, v));
  for (let i = 0; i < pixels.length; i++) {
    if (layer.format === 3) { data[layer.start + (i >> 1)] = pixels[i] | (pixels[i + 1] << 4); i++; }
    else data[layer.start + i] = pixels[i] | (layer.format === 1 ? Math.round(alpha[i] * 7 / 255) << 5 : 0);
  }
  const archive = new NARC();
  archive.filenames = s.archive.filenames;
  archive.endiannessOfBeginning = s.archive.endiannessOfBeginning;
  archive.files = s.files.slice();
  archive.files[layer.member] = data;
  if (scroll) archive.files[78] = scroll;
  setRomFileReplacement(project, s.fileId, archive.save());
  s.files[layer.member] = data;
  if (scroll) s.files[78] = scroll;
}
