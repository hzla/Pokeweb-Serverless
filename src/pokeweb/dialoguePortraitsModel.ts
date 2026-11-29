import { readAscii, readU32 } from "../nds/binary";
import portraitHooks from "../assets/codeinjection/dialoguePortraitHooks.json";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import { completeStockVsPortrait, readStockVsPortrait, STOCK_VS_PORTRAITS } from "./dialoguePortraitStock";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { appendCutout256, expandPortraitChannel, FIELD_PORTRAIT_HEIGHT, FIELD_PORTRAIT_WIDTH, outlineSilhouette, readFieldPortrait, type PortraitImage } from "./dialoguePortraitArt";
import { addRomFile, getRomFileBytes, setRomFileReplacement } from "./fileSystemModel";
import { quantizeFrames } from "./gifAnimationFrames";
import { getOverlayInfo, getOverlayWorkingBytes } from "./overlayEditModel";
import { activeRomMatchesProject, loadActiveRomBytes } from "./persistence";
import { listCodeInjectionDlls, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

const ARCHIVE = "a/0/5/0";
const CATALOG = "dialogue-portraits/catalog.json";
const runtimes = {
  IRDO: { dll: "DialoguePortraitsW2.dll", url: new URL("../assets/codeinjection/DialoguePortraitsW2.dll", import.meta.url) },
  IREO: { dll: "DialoguePortraitsB2.dll", url: new URL("../assets/codeinjection/DialoguePortraitsB2.dll", import.meta.url) },
};
type PortraitGame = keyof typeof runtimes;
const REQUIRED_ROM = "Dialogue portraits require US Black 2 or White 2 revision 0.";
const LEGACY_RUNTIME_HASHES = new Set([
  "c129bc6ea5b35b6f7a302bf5b4cd9a2d1163599b5e232f262877b2b14a2a23a4",
  "a543cea81c12744744d73d8a5b173ed45da6fd58c773007f9b22a3ed6cf7f9a8",
]);

export type DialoguePortrait = { member: number; name: string; custom?: true };
export type PortraitCrop = { x: number; y: number; width: number; height: number };
function supportedGame(idCode: string): idCode is PortraitGame {
  return idCode === "IRDO" || idCode === "IREO";
}

export function supportsDialoguePortraits(project: ProjectState): boolean {
  return project.session.baseRom === "BW2" && supportedGame(project.romInfo.idCode)
    && (project.originalRomBytes?.[0x1e] ?? 0) === 0;
}
export function hasDialoguePortraitRuntime(project: ProjectState): boolean {
  const game = project.romInfo.idCode;
  return supportedGame(game) && listCodeInjectionDlls(project).some(module => module.path === `patches/${runtimes[game].dll}`);
}

const retainedRoms = new WeakMap<ProjectState, NintendoDSRom>();
function retainedRom(project: ProjectState) {
  if (!project.originalRomBytes) return retainedRoms.get(project);
  const rom = retainedRoms.get(project);
  if (rom?.data === project.originalRomBytes) return rom;
  const current = new NintendoDSRom(project.originalRomBytes, { fileData: "view" });
  retainedRoms.set(project, current);
  return current;
}
async function sourceRom(project: ProjectState) {
  const cached = retainedRom(project);
  if (cached) return cached;
  const bytes = await activeRomMatchesProject(project) ? await loadActiveRomBytes() : undefined;
  if (!bytes) throw new Error("Reload the ROM before editing portraits.");
  const rom = new NintendoDSRom(bytes, { fileData: "view" });
  retainedRoms.set(project, rom);
  return rom;
}
function readPath(project: ProjectState, rom: NintendoDSRom | undefined, path: string) {
  const id = rom?.filenames.idOf(path);
  if (id !== undefined) return getRomFileBytes(project, rom!, id);
  return project.fileSystem?.additions?.[path];
}
function catalog(project: ProjectState, rom: NintendoDSRom | undefined): DialoguePortrait[] {
  const bytes = readPath(project, rom, CATALOG);
  if (!bytes) return [];
  const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(data)) throw new Error("Invalid dialogue portrait catalog.");
  const seen = new Set<number>();
  return data.map(entry => {
    if (!entry || typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 80
        || (entry.custom !== undefined && entry.custom !== true)
        || !Number.isInteger(entry.member) || entry.member < 9 || entry.member > 0xffff || seen.has(entry.member)) {
      throw new Error("Invalid dialogue portrait catalog entry.");
    }
    seen.add(entry.member);
    return { name: entry.name, member: entry.member, ...(entry.custom ? { custom: true } : {}) };
  });
}
export function dialoguePortraitCatalog(project: ProjectState): DialoguePortrait[] {
  return catalog(project, retainedRom(project));
}
export async function loadDialoguePortraitCatalog(project: ProjectState): Promise<DialoguePortrait[]> {
  return catalog(project, await sourceRom(project));
}
export function dialoguePortraitPreview(project: ProjectState, member: number): PortraitImage {
  const raw = readPath(project, retainedRom(project), ARCHIVE);
  if (!raw) throw new Error("Missing native bitmap sprite archive.");
  return readFieldPortrait(new NARC(raw), member);
}

export function prepareDialoguePortrait(source: PortraitImage, options: { crop?: PortraitCrop; outline?: boolean } = {}): PortraitImage {
  const { width, height, data } = source;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || data.length !== width * height * 4)
    throw new Error("Invalid portrait image.");
  const crop = options.crop ?? { x: 0, y: 0, width, height };
  if (![crop.x, crop.y, crop.width, crop.height].every(Number.isInteger) || crop.x < 0 || crop.y < 0
      || crop.width < 1 || crop.height < 1 || crop.x + crop.width > width || crop.y + crop.height > height)
    throw new Error("The crop must fit inside the PNG.");
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = crop.y; y < crop.y + crop.height; ++y) for (let x = crop.x; x < crop.x + crop.width; ++x) {
    if (data[(y * width + x) * 4 + 3] < 128) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1);
    top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (left >= right) throw new Error("The portrait needs visible pixels.");
  const w = right - left, h = bottom - top;
  const scale = Math.min(1, (FIELD_PORTRAIT_WIDTH - 4) / w, (FIELD_PORTRAIT_HEIGHT - 2) / h);
  const scaledW = Math.max(1, Math.round(w * scale)), scaledH = Math.max(1, Math.round(h * scale));
  const xAt = Math.max(2, Math.min(120 - Math.floor(scaledW / 2), FIELD_PORTRAIT_WIDTH - 2 - scaledW));
  const yAt = FIELD_PORTRAIT_HEIGHT - scaledH;
  const pixels = new Uint8ClampedArray(FIELD_PORTRAIT_WIDTH * FIELD_PORTRAIT_HEIGHT * 4);
  // Weight color by coverage so transparent pixels cannot bleed into the cutout.
  for (let y = 0; y < scaledH; ++y) for (let x = 0; x < scaledW; ++x) {
    const x0 = left + x * w / scaledW, x1 = left + (x + 1) * w / scaledW;
    const y0 = top + y * h / scaledH, y1 = top + (y + 1) * h / scaledH;
    let coverage = 0;
    const rgb = [0, 0, 0];
    for (let sy = Math.floor(y0); sy < Math.ceil(y1); ++sy) for (let sx = Math.floor(x0); sx < Math.ceil(x1); ++sx) {
      const at = (sy * width + sx) * 4;
      const alpha = data[at + 3] / 255 * (Math.min(sx + 1, x1) - Math.max(sx, x0)) * (Math.min(sy + 1, y1) - Math.max(sy, y0));
      coverage += alpha;
      for (let c = 0; c < 3; ++c) rgb[c] += data[at + c] * alpha;
    }
    if (coverage < (x1 - x0) * (y1 - y0) / 2) continue;
    pixels.set([...rgb.map(value => Math.round(value / coverage * 31 / 255) << 3), 255],
      ((yAt + y) * FIELD_PORTRAIT_WIDTH + xAt + x) * 4);
  }
  const image = { width: FIELD_PORTRAIT_WIDTH, height: FIELD_PORTRAIT_HEIGHT, data: pixels };
  const frame = { width: image.width, height: image.height, pixels, index: 0, delayMs: 0 };
  if (!pixels.some((value, index) => index % 4 === 3 && value)) {
    throw new Error("No visible pixels at DS size. Try a tighter crop.");
  }
  // This leaves one visible slot for the outline when selected.
  pixels.set(quantizeFrames([frame], options.outline ? 254 : 255).frames[0].pixels);
  if (options.outline) outlineSilhouette(image);
  for (let at = 0; at < pixels.length; at += 4) {
    if (!pixels[at + 3]) continue;
    for (let channel = 0; channel < 3; ++channel)
      pixels[at + channel] = expandPortraitChannel(pixels[at + channel] >> 3);
  }
  return image;
}

function verifyRuntimeHooks(project: ProjectState, rom: NintendoDSRom, game: PortraitGame, binary: Uint8Array) {
  const hooks = portraitHooks.map(site => ({ overlay: site.overlay, ...site[game] }));
  const modulePath = `patches/${runtimes[game].dll}`;
  let runtimeInstalled = false;
  for (const hook of hooks) {
    const info = getOverlayInfo(project, rom, hook.overlay);
    if (!info) throw new Error(`Missing field overlay ${hook.overlay}.`);
    const pos = hook.address - info.ramAddress;
    const bytes = getOverlayWorkingBytes(project, rom, hook.overlay).subarray(pos, pos + hook.original.length / 2);
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
    if (pos < 0 || hex !== hook.original) throw new Error(`A native patch changed the portrait hook at 0x${hook.address.toString(16)}.`);
  }
  for (const entry of listCodeInjectionDlls(project)) {
    const raw = readPath(project, rom, entry.path);
    if (!raw) continue;
    if (entry.path === modulePath) {
      runtimeInstalled = raw.length === binary.length && raw.every((byte, i) => byte === binary[i]);
      if (runtimeInstalled || (game === "IRDO" && LEGACY_RUNTIME_HASHES.has(sha256Hex(raw)))) continue;
    }
    if (entry.path.toLowerCase() === modulePath.toLowerCase()) throw new Error("The dialogue portrait DLL path is already in use.");
    const rpm = parseRpm(raw, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of rpm.relocations) {
      const length = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
        : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
      if (hooks.some(h => String(h.overlay) === target.module && target.address < h.address + h.original.length / 2
          && h.address < target.address + length)) throw new Error(`Dialogue portraits conflict with ${entry.path}.`);
    }
  }
  return runtimeInstalled;
}


export async function loadStockPortraitPreviews(project: ProjectState): Promise<PortraitImage[]> {
  const rom = await sourceRom(project);
  if (!supportedGame(rom.idCode) || rom.data[0x1e] !== 0) throw new Error(REQUIRED_ROM);
  const installed = new Map(catalog(project, rom).filter(entry => !entry.custom).map(entry => [entry.name, entry.member]));
  const field = installed.size ? new NARC(getRomFileBytes(project, rom, rom.fileId(ARCHIVE))) : undefined;
  let source: NARC | undefined;
  return Promise.all(STOCK_VS_PORTRAITS.map(({ name }, i) => {
    const member = installed.get(name);
    if (field && member !== undefined) return completeStockVsPortrait(name, readFieldPortrait(field, member), true);
    source ??= new NARC(getRomFileBytes(project, rom, rom.fileId("a/2/6/7")));
    return completeStockVsPortrait(name, prepareDialoguePortrait(readStockVsPortrait(source, i)));
  }));
}

export async function installStockDialoguePortraits(project: ProjectState, runtimeBytes?: Uint8Array): Promise<DialoguePortrait[]> {
  return (await stagePortraits(project, runtimeBytes)).stock;
}

export async function importCustomDialoguePortrait(
  project: ProjectState, name: string, image: PortraitImage, runtimeBytes?: Uint8Array,
): Promise<DialoguePortrait> {
  const trimmedName = name.trim();
  if (!trimmedName || trimmedName.length > 80) throw new Error("Enter a portrait name of 1–80 characters.");
  if (image.width !== FIELD_PORTRAIT_WIDTH || image.height !== FIELD_PORTRAIT_HEIGHT) {
    throw new Error("Prepare the portrait at DS size before importing.");
  }
  const { imported } = await stagePortraits(project, runtimeBytes, { name: trimmedName, image });
  return imported!;
}

async function stagePortraits(project: ProjectState, runtimeBytes: Uint8Array | undefined, custom?: { name: string; image: PortraitImage }) {
  if (!supportsDialoguePortraits(project)) throw new Error(REQUIRED_ROM);
  const rom = await sourceRom(project);
  const game = rom.idCode;
  if (!supportedGame(game) || game !== project.romInfo.idCode || rom.data[0x1e] !== 0) throw new Error(REQUIRED_ROM);
  const profile = runtimes[game];
  let binary = runtimeBytes;
  if (!binary) {
    const response = await fetch(profile.url);
    if (!response.ok) throw new Error("Could not load the dialogue portrait runtime.");
    binary = new Uint8Array(await response.arrayBuffer());
  }
  const runtime = binary;
  return installCodeInjectionPatch(project, async staged => {
    const runtimeInstalled = verifyRuntimeHooks(staged, rom, game, runtime);
    const fileId = rom.fileId(ARCHIVE);
    const archive = new NARC(getRomFileBytes(staged, rom, fileId));
    const entries = catalog(staged, rom);
    let stock = entries.filter(entry => !entry.custom);
    if (entries.length && (stock.length !== STOCK_VS_PORTRAITS.length
        || stock.some(({ name }, i) => name !== STOCK_VS_PORTRAITS[i].name))) {
      throw new Error("The installed dialogue portrait catalog is incompatible.");
    }
    if (readAscii(archive.files[4] ?? new Uint8Array(), 0, 4) !== "RNAN"
        || !archive.files[5] || readU32(archive.files[5], 32) !== 0x100010) {
      throw new Error("The native field sprite archive has an unsupported layout.");
    }
    const addCount = (stock.length ? 0 : STOCK_VS_PORTRAITS.length) + Number(!!custom);
    if (archive.files.length + addCount * 3 > 0xffff) throw new Error("The sprite archive is full.");
    let refreshedStock = false;
    const installed = await Promise.all(stock.map(async ({ name, member }) => {
      const previous = readFieldPortrait(archive, member);
      const completed = await completeStockVsPortrait(name, previous, true);
      return { member, previous, completed };
    }));
    for (const { member, previous, completed } of installed) {
      if (completed === previous) continue;
      const appendedAt = archive.files.length;
      appendCutout256(archive, completed);
      // Replace the triplet at its original member so existing script operands stay valid.
      const completedMembers = archive.files.splice(appendedAt);
      archive.files.splice(member, completedMembers.length, ...completedMembers);
      refreshedStock = true;
    }
    if (!stock.length) {
      const source = new NARC(getRomFileBytes(staged, rom, rom.fileId("a/2/6/7")));
      const images = await Promise.all(STOCK_VS_PORTRAITS.map(({ name }, i) =>
        completeStockVsPortrait(name, prepareDialoguePortrait(readStockVsPortrait(source, i)))));
      stock = STOCK_VS_PORTRAITS.map(({ name }, i) => {
        const member = archive.files.length;
        appendCutout256(archive, images[i]);
        return { name, member };
      });
      entries.push(...stock);
    }
    let imported: DialoguePortrait | undefined;
    if (custom) {
      imported = { name: custom.name, member: archive.files.length, custom: true };
      appendCutout256(archive, custom.image);
      entries.push(imported);
    }
    if (!runtimeInstalled) stageCodeInjectionDll(staged, profile.dll, runtime, "patches");
    if (addCount || refreshedStock) setRomFileReplacement(staged, fileId, archive.save());
    if (addCount) {
      const catalogBytes = new TextEncoder().encode(JSON.stringify(entries));
      const catalogId = rom.filenames.idOf(CATALOG);
      if (catalogId === undefined) addRomFile(staged, CATALOG, catalogBytes);
      else setRomFileReplacement(staged, catalogId, catalogBytes);
    }
    return { stock, imported };
  }, rom.data);
}
