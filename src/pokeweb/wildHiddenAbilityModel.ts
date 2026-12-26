import { loadOverlayTable } from "../nds/code";
import { decompressCode } from "../nds/codeCompression";
import { NintendoDSRom } from "../nds/rom";
import runtimes from "../../runtime/wild-hidden-abilities/runtimes.json";
import { recordGenericChange } from "./actionChangelog";
import { installCodeInjectionPatch, loadCodeInjectionNarcs } from "./codeInjectionInstall";
import { getRomFileBytes } from "./fileSystemModel";
import { listCodeInjectionDlls, readCodeInjectionFile, stageCodeInjectionDll } from "./pmcModel";
import type { ProjectState, RawRecord } from "./projectStore";
import { parseRpm, writeRpm, type RpmModule } from "./rpm";

export const WILD_HIDDEN_ABILITY_CHANCE = "wild_hidden_ability_chance";
const VERSION = "1.0.0";
type Game = keyof typeof runtimes;

function gameFor(project: ProjectState): Game | undefined {
  const { baseRom, baseVersion } = project.session;
  if (baseVersion !== "B" && baseVersion !== "W" && baseVersion !== "B2" && baseVersion !== "W2") return undefined;
  if (baseRom !== (baseVersion === "B" || baseVersion === "W" ? "BW" : "BW2")) return undefined;
  if (project.romInfo.idCode !== runtimes[baseVersion].idCode || (project.originalRomBytes?.[0x1e] ?? 0) !== 0) return undefined;
  return baseVersion;
}

function storageFor(game: Game) {
  // Use spare bits outside the BW2 tutor list and Cascade's separate chance byte.
  return game === "B" || game === "W"
    ? { field: "padding", shift: 16, offset: 0x3b, size: 0x3c }
    : { field: "driftveil_tutor", shift: 24, offset: 0x3f, size: 0x4c };
}

function fileName(game: Game): string {
  return `PokewebWildHiddenAbilities${game}.dll`;
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../gu) ?? [], byte => parseInt(byte, 16));
}

function buildDll(game: Game): Uint8Array {
  const runtime = runtimes[game];
  const code = fromHex(runtime.codeHex);
  return writeRpm({
    code, bssSize: 0, baseAddress: 0,
    symbols: [{ name: null, address: runtime.entry, size: code.length, type: "FUNCTION_THM", attributes: 0 }],
    relocations: [{ target: { module: String(runtime.overlay), address: runtime.hook | 1, type: "THUMB_BRANCH_LINK" }, sourceSymbolIndex: 0 }],
    metadata: { PMCGameID: game, PMCModulePriority: 4, PMCVersion: VERSION },
  }, { ident: "DLXF" });
}

function sameBytes(actual: Uint8Array | undefined, expected: Uint8Array): boolean {
  return actual?.length === expected.length && expected.every((byte, index) => byte === actual[index]);
}

export function getWildHiddenAbilityStatus(project: ProjectState): "unsupported" | "available" | "installed" {
  const game = gameFor(project);
  if (!game) return "unsupported";
  const path = `patches/${fileName(game)}`;
  const module = listCodeInjectionDlls(project).find(entry => entry.path.toLowerCase() === path.toLowerCase());
  if (!module) return "available";
  const rom = project.originalRomBytes ? new NintendoDSRom(project.originalRomBytes, { fileData: "view" }) : undefined;
  const bytes = readCodeInjectionFile(project, rom, module.path);
  if (sameBytes(bytes, buildDll(game))) return "installed";
  // Browser projects can keep the source ROM offloaded while the editor is open.
  if (!rom && !bytes && module.gameId === game && module.version === VERSION) return "installed";
  return "available";
}

export function wildHiddenAbilityChance(project: ProjectState, id: number, raw: RawRecord): number | undefined {
  const game = gameFor(project);
  if (!game || id <= 0) return undefined;
  const { field, shift, size } = storageFor(game);
  if (project.narcs.personal?.rawFiles[id]?.length !== size || raw[field] === undefined) return undefined;
  if (getWildHiddenAbilityStatus(project) !== "installed") return undefined;
  const chance = (raw[field] >>> shift) & 255;
  return chance <= 100 ? chance : 0;
}

export function writeWildHiddenAbilityChance(project: ProjectState, raw: RawRecord, chance: number): void {
  if (!Number.isInteger(chance) || chance < 0 || chance > 100) throw new Error("Chance must be a whole percentage from 0 to 100.");
  const game = gameFor(project);
  if (!game) throw new Error("This ROM does not support wild hidden abilities.");
  const { field, shift } = storageFor(game);
  raw[field] = ((raw[field] & ~(255 << shift)) | (chance << shift)) >>> 0;
}

export function installWildHiddenAbilities(project: ProjectState) {
  return installCodeInjectionPatch(project, staged => {
    const game = gameFor(staged);
    if (!game) throw new Error("Wild Hidden Abilities requires US revision-0 Black, White, Black 2, or White 2.");
    const runtime = runtimes[game];
    const rom = new NintendoDSRom(staged.originalRomBytes!, { fileData: "view" });
    if (rom.idCode !== runtime.idCode) throw new Error("Reload the matching ROM to enable wild hidden abilities.");
    const overlay = loadOverlayTable(staged.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
      (_, id) => getRomFileBytes(staged, rom, id), new Set([runtime.overlay])).get(runtime.overlay);
    if (!overlay) throw new Error("The wild encounter overlay is missing.");
    const overlayData = staged.overlays[runtime.overlay] ?? overlay.data;
    const arm9 = decompressCode(staged.arm9.length ? staged.arm9 : rom.arm9);
    for (const signature of runtime.signatures) {
      const main = signature.module === "ARM9";
      const offset = signature.address - (main ? rom.arm9RamAddress : overlay.ramAddress);
      const expected = fromHex(signature.hex);
      const actual = (main ? arm9 : overlayData).subarray(offset, offset + expected.length);
      if (offset < 0 || !sameBytes(actual, expected)) throw new Error("This ROM uses a different wild encounter routine or native ability binding.");
    }

    const name = fileName(game);
    const path = `patches/${name}`;
    const dll = buildDll(game);
    const own = readCodeInjectionFile(staged, rom, path);
    if (own && !sameBytes(own, dll)) throw new Error(`${path} is already used by a different module.`);
    for (const module of listCodeInjectionDlls(staged)) {
      const bytes = readCodeInjectionFile(staged, rom, module.path);
      if (!bytes) continue;
      if (module.path.toLowerCase() === path.toLowerCase()) {
        if (module.path !== path || !sameBytes(bytes, dll)) throw new Error(`${module.path} is already occupied. Restore the standard wild hidden abilities DLL before installing.`);
        continue;
      }
      let rpm: RpmModule;
      try { rpm = parseRpm(bytes, { allowedMagics: ["DLXF"] }); } catch { continue; }
      const conflicts = rpm.relocations.some(({ target, sourceSymbolIndex }) => {
        if (target.module !== String(runtime.overlay) && target.module !== "ARM9" && target.module !== "0") return false;
        const segment = target.module === "0" ? "ARM9" : target.module;
        const address = target.address & ~1;
        const size = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size ?? 0
          : target.type === "THUMB_BRANCH_SAFESTACK" ? 16 : target.type === "THUMB_BRANCH" ? 12 : 4;
        return runtime.signatures.some(signature => segment === signature.module && address < signature.address + signature.hex.length / 2
          && address + size > signature.address);
      });
      if (conflicts) throw new Error(`Wild Hidden Abilities conflicts with ${module.fileName}.`);
    }

    loadCodeInjectionNarcs(staged, rom, ["personal"]);
    if (!own) {
      const personal = staged.narcs.personal!;
      const { field, shift, offset, size } = storageFor(game);
      const occupied = personal.rawFiles.findIndex((bytes, id) => {
        if (bytes.length !== size) return false;
        const value = personal.records.get(id)?.raw?.[field];
        return bytes[offset] !== 0 || (value !== undefined && ((value >>> shift) & 255) !== 0);
      });
      if (occupied !== -1) throw new Error(`Personal record ${occupied} already uses the reserved wild chance byte.`);
    }
    const result = stageCodeInjectionDll(staged, name, dll);
    recordGenericChange(staged, "code_injection", "Enabled per-Pokémon wild hidden ability chances.", "Wild Hidden Abilities", {
      key: "code-injection:wild-hidden-abilities",
    });
    return result;
  });
}
