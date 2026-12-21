import manifest from "../assets/codeinjection/vsBannersManifest.json";
import { readAscii, readU16, readU32, writeU16 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { NARC } from "../nds/narc";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import type { Gen5Version } from "./constants";
import { getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { getOverlayInfo, getOverlayWorkingBytes, applyOverlayBytes } from "./overlayEditModel";
import { loadActiveRomBytes } from "./persistence";
import { listCodeInjectionDlls, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm, writeRpm } from "./rpm";
import { BW_EFFECTS, BW2_EFFECTS, validVsTable, isVsTransition } from "./vsTransitions";

const assets = {
  B: new URL("../assets/codeinjection/VsBannersB.dll", import.meta.url),
  W: new URL("../assets/codeinjection/VsBannersW.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/VsBannersB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/VsBannersW2.dll", import.meta.url),
};
const layouts = {
  B: [0x538f6, 0x9bee4], W: [0x538ee, 0x9befc],
  B2: [0x53300, 0x8e2bc], W2: [0x532f4, 0x8e2e8],
};
export type VsArt = { name: string; chars: number; palette: number; effect?: number; player?: boolean; scene?: number };
const hex = (data: Uint8Array) => Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
const filename = (game: Gen5Version) => `VsBanners${game}.dll`;
export function vsInstalled(project: ProjectState) {
  return listCodeInjectionDlls(project).some(m => m.path === `patches/VsBanners${project.session.baseVersion}.dll`);
}

function checkRuntime(game: Gen5Version, bytes: Uint8Array) {
  const rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] });
  const { offset, prefix, hooks } = manifest[game];
  const config = rpm.code.subarray(offset, offset + 1032);
  const external = rpm.relocations.filter(r => r.target.module !== "base");
  if (rpm.metadata.PMCGameID !== game || hex(rpm.code.subarray(0, offset)) !== prefix ||
    external.length !== hooks.length || !hooks.every(h => external.some(r => r.target.type === "THUMB_BRANCH_LINK" &&
      r.target.address === h.address && r.target.module === String(h.overlay))) ||
    config.length !== 1032 || readAscii(config, 0, 4) !== "VBS1" || readU16(config, 4) > 256)
    throw new Error("Unrecognized VS Banners module.");
  return { rpm, config };
}

function checkHooks(project: ProjectState, rom: NintendoDSRom, game: Gen5Version) {
  const { hooks } = manifest[game];
  if (game.endsWith("2")) {
    const preset = getOverlayWorkingBytes(project, rom, 147);
    const bindings = new NARC(getRomFileBytes(project, rom, rom.fileId("a/2/6/8")));
    if (readU32(preset, 28) !== 14 || bindings.files[14]?.length !== 52 || bindings.files[14][0] !== 1)
      throw new Error("Custom VS banners require the standard Cheren scene layout.");
  }
  for (const hook of hooks) {
    const info = getOverlayInfo(project, rom, hook.overlay);
    const data = getOverlayWorkingBytes(project, rom, hook.overlay);
    const at = hook.address - (info?.ramAddress ?? 0);
    if (at < 0 || hex(data.subarray(at, at + 4)) !== hook.expected)
      throw new Error(`VS hook in overlay ${hook.overlay} has been modified.`);
  }
  for (const entry of listCodeInjectionDlls(project)) {
    if (entry.fileName.toLowerCase() === filename(game).toLowerCase()) throw new Error("VS Banners is already present.");
    const bytes = project.fileSystem?.additions?.[entry.path] ?? getRomFileBytes(project, rom, rom.fileId(entry.path));
    const dll = parseRpm(bytes, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of dll.relocations) {
      const size = target.type === "FULL_COPY" ? dll.symbols[sourceSymbolIndex].size : target.type === "THUMB_BRANCH_LINK" ? 4 : 16;
      if (hooks.some(h => String(h.overlay) === target.module && h.address < target.address + size && h.address + 4 > target.address))
        throw new Error(`VS banner hook conflicts with ${entry.fileName}.`);
    }
  }
}

export async function installVsBanners(project: ProjectState) {
  await installCodeInjectionPatch(project, async staged => {
    const { rom, game } = await loadVsBanners(staged);
    checkHooks(staged, rom, game);
    const response = await fetch(assets[game]);
    if (!response.ok) throw new Error("Could not load the VS Banners module.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    checkRuntime(game, bytes);
    stageCodeInjectionDll(staged, filename(game), bytes);
    recordGenericChange(staged, "code_injection", "Installed Expanded VS Banners.", "VS Banners", { key: "code-injection:vs-banners" });
  });
}

function stockArt(sequel: boolean): VsArt[] {
  if (!sequel) {
    const names = ["Hilbert", "Hilda", "Cheren", "Bianca", "Chili", "Cress", "Cilan", "Lenora", "Burgh", "Elesa", "Clay", "Skyla", "Brycen", "Iris", "Drayden", "Shauntal", "Grimsley", "Marshal", "Caitlin", "Alder", "N", "Ghetsis"];
    return [
      ...names.map((name, chars) => ({ name, chars, palette: chars + 22, player: chars < 2, effect: chars < 2 ? undefined : chars + 8 })),
      { name: "N · final battle", chars: 20, palette: 42, effect: 29 },
    ];
  }
  const names = ["Hugh", "Cheren", "Roxie", "Burgh", "Elesa", "Clay", "Skyla", "Drayden", "Marlon", "Shauntal", "Grimsley", "Marshal", "Caitlin", "Iris"];
  return [
    ...names.map((name, chars) => ({ name, chars, palette: 53 + chars, effect: 10 + chars })),
    { name: "Iris · second pose", chars: 14, palette: 66 },
    { name: "Ghetsis", chars: 15, palette: 67, effect: 27 },
    { name: "Colress", chars: 16, palette: 68, effect: 24 },
    { name: "N", chars: 17, palette: 69, effect: 25 },
    { name: "Benga", chars: 45, palette: 71, effect: 30 },
    { name: "Colress · alternate", chars: 46, palette: 68, effect: 31 },
    ...["Nate", "Rosa"].flatMap((name, i) => ["", " · pose 2", " · pose 3"].map((suffix, j) => ({
      name: name + suffix, chars: 47 + i * 3 + j, palette: 72 + i * 2 + Number(j > 0), player: true,
    }))),
  ];
}

export async function loadVsBanners(project: ProjectState) {
  const bytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!bytes) throw new Error("Reload the ROM to edit VS banners.");
  const game = project.session.baseVersion as Gen5Version;
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  if (manifest[game]?.code !== rom.idCode || rom.data[0x1e] !== 0) throw new Error("VS banners require a US revision 0 ROM.");
  const sequel = game.endsWith("2");
  const overlay = sequel ? 36 : 21;
  const [at, classes] = layouts[game];
  const stock = sequel ? BW2_EFFECTS : BW_EFFECTS;
  const data = getOverlayWorkingBytes(project, rom, overlay);
  const ram = getOverlayInfo(project, rom, overlay)!.ramAddress;
  const pointer = (sequel ? 0x46c10 : 0x478cc) + (game.startsWith("B") ? 8 : 0);
  if (!validVsTable(data, at, stock) || readU32(data, pointer) !== ram + at) throw new Error("Unsupported VS transition table.");
  const rows = stock.slice(0, sequel ? 27 : 25).map((original, i) => {
    const pos = classes + i * (sequel ? 3 : 2);
    const classId = sequel ? project.arm9[pos] : project.arm9[pos] & 127;
    const group = sequel ? project.arm9[pos + 1] : (readU16(project.arm9, pos) >> 7) & 15;
    if (group >= (sequel ? 14 : 11)) throw new Error("Unsupported special trainer class table.");
    return { classId, original, effect: data[at + i] };
  });
  const fileId = rom.fileId(sequel ? "a/2/6/7" : "a/1/8/0");
  const archive = new NARC(getRomFileBytes(project, rom, fileId));
  const art = stockArt(sequel);
  // Both engines use byte-sized resource references. Resolve the actual
  // texture/palette pair so a remapped ROM edits the portrait it displays.
  const presets = getOverlayWorkingBytes(project, rom, sequel ? 147 : 74);
  const bindings = sequel ? new NARC(getRomFileBytes(project, rom, rom.fileId("a/2/6/8"))) : undefined;
  for (const item of art) {
    if (!item.effect) continue;
    const effect = item.effect;
    if (bindings) {
      // The wrappers for Colress and N reverse preset order.
      const index = effect === 24 ? 15 : effect === 25 ? 14 : effect - 10;
      item.scene = readU32(presets, 16 + index * 12);
      const binding = bindings.files[item.scene];
      if (!binding || binding.length < 52 || !binding[0]) throw new Error("Missing VS portrait binding.");
      item.chars = binding[45];
      item.palette = binding[46];
      if (effect === 23 && binding.length >= 100) {
        const second = art.find(a => a.name === "Iris · second pose")!;
        second.scene = item.scene;
        second.chars = binding[93];
        second.palette = binding[94];
      }
    } else {
      const offset = 16 + 20 * (effect - 10);
      item.scene = readU32(presets, offset);
      item.chars = readU32(presets, offset + 4);
      item.palette = readU32(presets, offset + 8);
    }
    if (!archive.files[item.chars] || !archive.files[item.palette]) throw new Error("Invalid VS artwork index.");
  }
  const path = "patches/" + filename(game);
  const stored = rom.filenames.idOf(path);
  const dll = vsInstalled(project) ? project.fileSystem?.additions?.[path] ?? (stored === undefined ? undefined : getRomFileBytes(project, rom, stored)) : undefined;
  const runtime = dll && checkRuntime(game, dll);
  const overrides = new Map<number, number>();
  if (runtime) {
    const c = runtime.config;
    if (c[7] && (c[6] < (sequel ? 76 : 44) || c[6] + 2 * c[7] > Math.min(256, archive.files.length))) throw new Error("Invalid VS artwork range.");
    for (let i = 0; i < c[7]; i++) {
      const chars = c[6] + 2 * i;
      art.push({ name: `Custom ${i + 1}`, chars, palette: chars + 1, effect: 101 + i });
    }
    for (let j = 0; j < readU16(c, 4); j++) {
      const pos = 8 + 4 * j;
      const id = readU16(c, pos);
      if (overrides.has(id) || c[pos + 3] > c[7] || !isVsTransition(c[pos + 2], sequel)) throw new Error("Invalid VS override.");
      overrides.set(id, c[pos + 3] ? 100 + c[pos + 3] : c[pos + 2]);
    }
  }
  return { rom, game, sequel, overlay, at, rows, fileId, archive, art, runtime, overrides, dll };
}
export type VsModel = Awaited<ReturnType<typeof loadVsBanners>>;

export function setClassBanner(project: ProjectState, model: VsModel, row: number, effect: number) {
  const entry = model.rows[row];
  if (!entry || (effect !== entry.original && !isVsTransition(effect, model.sequel))) throw new Error("Invalid class transition.");
  const next = getOverlayWorkingBytes(project, model.rom, model.overlay).slice();
  if (next[model.at + row] !== entry.effect) throw new Error("Class assignment changed. Reopen VS Banners.");
  next[model.at + row] = effect;
  applyOverlayBytes(project, model.rom, model.overlay, next);
  entry.effect = effect;
}

function saveRuntime(project: ProjectState, m: VsModel, config: Uint8Array) {
  if (!m.dll) throw new Error("Install Expanded VS Banners first.");
  const { rpm, config: target } = checkRuntime(m.game, m.dll);
  target.set(config);
  const next = writeRpm(rpm, { ident: "DLXF" });
  const runtime = checkRuntime(m.game, next);
  stageCodeInjectionDll(project, filename(m.game), next, "patches", project.originalRomBytes ?? m.rom.data);
  m.dll = next;
  m.runtime = runtime;
}

export function setTrainerBanner(project: ProjectState, m: VsModel, id: number, effect: number) {
  if (!m.runtime || !Number.isInteger(id) || id < 0 || id > 65535 || (effect !== 0 && effect !== 5 && !m.art.some(a => a.effect === effect)))
    throw new Error("Invalid VS override or missing patch.");
  const values = new Map(m.overrides);
  if (effect) values.set(id, effect); else values.delete(id);
  if (values.size > 256) throw new Error("All 256 override slots are used.");
  const c = m.runtime.config.slice();
  c.fill(0, 8);
  writeU16(c, 4, values.size);
  let pos = 8;
  for (const [trainer, value] of values) {
    writeU16(c, pos, trainer);
    c[pos + 2] = value > 100 ? (m.sequel ? 11 : 10) : value;
    c[pos + 3] = value > 100 ? value - 100 : 0;
    pos += 4;
  }
  saveRuntime(project, m, c);
  m.overrides = values;
  recordGenericChange(project, "code_injection", `Trainer ${id} VS banner changed.`, "VS Banners", { key: `trainer:${id}:data:vs` });
}

export function duplicateBanner(project: ProjectState, m: VsModel, source: VsArt) {
  if (!m.runtime) throw new Error("Install Expanded VS Banners first.");
  const c = m.runtime.config.slice();
  const chars = m.archive.files.length;
  if (chars < (m.sequel ? 76 : 44) || chars > 254 || (c[7] && chars !== c[6] + 2 * c[7])) throw new Error("No contiguous VS artwork slots available.");
  if (!c[7]) c[6] = chars;
  c[7]++;
  const art = { name: `Custom ${c[7]}`, chars, palette: chars + 1, effect: 100 + c[7] };
  const archive = new NARC(m.archive.save());
  archive.files.push(archive.files[source.chars].slice(), archive.files[source.palette].slice());
  const bytes = archive.save();
  saveRuntime(project, m, c);
  setRomFileReplacement(project, m.fileId, bytes);
  m.archive = archive;
  m.art.push(art);
  return art;
}
