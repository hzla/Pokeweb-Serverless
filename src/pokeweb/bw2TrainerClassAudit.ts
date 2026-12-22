import { align, readU32 } from "../nds/binary";
import type { NintendoDSRom } from "../nds/rom";
import { BW2_TRAINER_CLASS_COUNT } from "./bw2TrainerClassResources";
import { getRomFileBytes } from "./fileSystemModel";
import { GEN5_HEAP_START_OFFSETS } from "./hiddenItemArena";
import { FIVE_BOX_PMC_LOAD_ADDRESS } from "./pmcFiveBoxRuntime";
import { listCodeInjectionDlls, PMC_OVERLAY_RESERVED_SIZE, pmcOverlayReservationForVersion } from "./pmcModel";
import type { ProjectState } from "./projectStore";
import { parseRpm } from "./rpm";

const RAM = 0x02004000;
const RAM_END = 0x02400000;
const profiles = {
  IREO: { version: "B2", getter: 0x2c734, table: 0x8e394, floor: 0x021fd080, neighbor: 0x0214c4a4 },
  IRDO: { version: "W2", getter: 0x2c760, table: 0x8e3c0, floor: FIVE_BOX_PMC_LOAD_ADDRESS, neighbor: 0x0214c4e4 },
} as const;

// The front sprite getter compares against an exclusive u8 limit. Leave 255
// unassigned, but budget a full row for it as the other two getters have no bound.
export const BW2_CLASS_LIMIT = 255;
const BLOCK_BYTES = 16 + 16 + 256 * 4; // native helper header, class metadata, records

type Range = { start: number; end: number };

function checkModules(project: ProjectState, rom: NintendoDSRom, ranges: Range[]) {
  for (const module of listCodeInjectionDlls(project)) {
    const staged = Object.entries(project.fileSystem?.additions ?? {}).find(([path]) =>
      path.toLowerCase() === module.path.toLowerCase());
    const file = rom.filenames.idOf(module.path);
    const data = staged?.[1] ?? (file === undefined ? undefined : getRomFileBytes(project, rom, file));
    if (!data) throw Error(`Cannot check trainer class conflicts with ${module.path}.`);
    const rpm = parseRpm(data, { allowedMagics: ["DLXF"] });
    for (const { target, sourceSymbolIndex } of rpm.relocations) {
      if (!["ARM9", "0"].includes(target.module.toUpperCase())) continue;
      const at = target.address & ~1;
      const size = target.type === "FULL_COPY" ? rpm.symbols[sourceSymbolIndex]?.size
        : target.type === "THUMB_BRANCH_SAFESTACK" ? 16
        : target.type === "THUMB_BRANCH" || target.type === "ARM_BRANCH" ? 12 : 4;
      if (!size || ranges.some(({ start, end }) => at < end && at + size > start)) {
        throw Error(`${module.path} conflicts with trainer class expansion at 0x${at.toString(16)}.`);
      }
    }
  }
}

/** Read-only preflight for the FIRST expansion. All returned addresses are RAM addresses.
 * Recheck the final export layout after staging all overlays and PMC changes.
 * No reservation is actually made by this function. */
export function auditBw2TrainerClasses(project: ProjectState, rom: NintendoDSRom,
  overlays = project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable) {
  if (project.session.baseRom !== "BW2" || rom.arm9RamAddress !== RAM || rom.data[30] !== 0 ||
      (rom.idCode !== "IREO" && rom.idCode !== "IRDO")) throw Error("Expected US Black 2 or White 2 revision 0.");
  const profile = profiles[rom.idCode];
  const { getter, table, version } = profile;
  const { arm9 } = project;
  const heap = GEN5_HEAP_START_OFFSETS[version];
  if (project.session.baseVersion !== version || arm9.length < table + BW2_TRAINER_CLASS_COUNT * 4 ||
      readU32(arm9, heap - 4) !== 0x0276dde0 || readU32(arm9, heap + 4) !== profile.neighbor) {
    throw Error("Unrecognized ARM9 layout for trainer classes.");
  }
  // Validate the complete getter block, including the separate back sprite
  // lookup. A blind range search also matches Thumb instructions at 0xbe18.
  const signatures = [
    [0, "81000148405c7047"],
    [12, "10b50122114217d00f4a0024a300d15a884204d10d48c05a0006000e10bd641c202cf3d3fff7e6ff012801d0012000e000200006000e10bdec2803d281000448405c10bd002010bd"],
    [96, "81000148405a7047"],
  ] as const;
  const pointers = [[8, 1], [84, -128], [88, -126], [92, 0], [104, 2]] as const;
  if (signatures.some(([offset, hex]) => hex.match(/../g)!.some((byte, i) => arm9[getter + offset + i] !== parseInt(byte, 16))) ||
      pointers.some(([offset, column]) => readU32(arm9, getter + offset) !== RAM + table + column)) {
    throw Error("Trainer class code or pointers have already changed.");
  }
  for (let i = 0; i < BW2_TRAINER_CLASS_COUNT; i++) {
    if (arm9[table + i * 4 + 1] > 1) throw Error("Resolve legacy trainer music or invalid class gender data first.");
  }
  for (let i = 0; i + 4 <= arm9.length; i += 4) {
    const relative = readU32(arm9, i) - (RAM + table);
    if (relative < 0 || relative >= BW2_TRAINER_CLASS_COUNT * 4) continue;
    if (i === 0xbe18 && readU32(arm9, i) === 0x02092400) continue;
    if (!pointers.some(([offset]) => getter + offset === i)) {
      throw Error(`Unexpected trainer class reference at ARM9 offset 0x${i.toString(16)}.`);
    }
  }
  const floor = readU32(arm9, heap);
  if (!overlays.length || overlays.length % 32 || floor % 4 || floor < Math.max(profile.floor, RAM + arm9.length)) {
    throw Error("Invalid ARM9 heap or overlay layout for trainer classes.");
  }
  let overlayEnd = 0;
  for (let at = 0; at < overlays.length; at += 32) {
    const id = readU32(overlays, at);
    const address = readU32(overlays, at + 4);
    const size = Math.max(readU32(overlays, at + 8), project.overlays[id]?.length ?? 0);
    if (address >= 0x02000000 && address < RAM_END) {
      overlayEnd = Math.max(overlayEnd, address + size + readU32(overlays, at + 12));
    }
  }
  const pmc = project.codeInjection?.pmc;
  if (pmc && !pmc.overlayBaseAddress) throw Error("Cannot verify the PMC overlay location.");
  const pmcBase = pmc?.overlayBaseAddress ?? profile.floor;
  const pmcEnd = pmc ? pmcBase + pmcOverlayReservationForVersion(pmc.version) : 0;
  if (Math.max(overlayEnd, pmcEnd) > floor) throw Error("An overlay or PMC reservation extends past the ARM9 heap boundary.");

  // Keep the full loader window free even on a clean ROM. Five-Box requires
  // the original White 2 base. Never use apparent zero padding or static BSS.
  const start = align(Math.max(floor, Math.max(profile.floor, pmcBase) + PMC_OVERLAY_RESERVED_SIZE), 32);
  const end = start + BLOCK_BYTES;
  if (end >= RAM_END) throw Error("Insufficient ARM9 arena space for trainer classes.");
  checkModules(project, rom, [
    { start: RAM + getter, end: RAM + getter + 108 },
    { start: RAM + table, end: RAM + table + BW2_TRAINER_CLASS_COUNT * 4 },
    { start: RAM + heap, end: RAM + heap + 4 }, { start, end },
  ]);
  return {
    originalTable: RAM + table, spriteLimit: RAM + getter + 68,
    spritePointer: RAM + getter + 92, genderPointer: RAM + getter + 8, approachPointer: RAM + getter + 104,
    heapPointer: RAM + heap, floor, overlayEnd, pmcEnd, start, table: start + 32, end,
  };
}
