import { align, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NintendoDSRom } from "../nds/rom";
import { findHiddenItemArenaBlock, GEN5_HEAP_START_OFFSETS, HIDDEN_ITEM_ARENA_HEADER, HIDDEN_ITEM_ARENA_SIZE, HIDDEN_ITEM_ROW_BYTES, readHiddenItemArenaBlock, writeHiddenItemArenaBlock } from "./hiddenItemArena";
import { MAX_HIDDEN_ITEM_COUNT, stockHiddenItemCount } from "./hiddenItemScript";
import { readNativeArm9HelperEnd } from "./nativeArm9HelperArena";
import { getOverlayInfo, getOverlayWorkingBytes, projectOverlayTable } from "./overlayEditModel";
import { loadActiveRomBytes } from "./persistence";
import { PMC_OVERLAY_RESERVED_SIZE, pmcOverlayReservationForVersion } from "./pmcModel";
import { FIVE_BOX_PMC_LOAD_ADDRESS } from "./pmcFiveBoxRuntime";
import type { ProjectState } from "./projectStore";

const LAYOUTS = {
  IRBO: { overlayId: 10, address: 0x02171534, pointers: [0x02164724, 0x02164768, 0x02164774], flagBase: 900, arenaAt: GEN5_HEAP_START_OFFSETS.B, stockArena: 0x02213d20, arenaNeighbors: [0x02735b40, 0x02151264] },
  IRAO: { overlayId: 10, address: 0x02171554, pointers: [0x02164744, 0x02164788, 0x02164794], flagBase: 900, arenaAt: GEN5_HEAP_START_OFFSETS.W, stockArena: 0x02213d40, arenaNeighbors: [0x02735b40, 0x02151284] },
  IREO: { overlayId: 12, address: 0x0216ce44, pointers: [0x0215f274, 0x0215f2bc, 0x0215f2cc], flagBase: 0xb04, arenaAt: GEN5_HEAP_START_OFFSETS.B2, stockArena: 0x021fd080, arenaNeighbors: [0x0276dde0, 0x0214c4a4] },
  IRDO: { overlayId: 12, address: 0x0216ce84, pointers: [0x0215f2b4, 0x0215f2fc, 0x0215f30c], flagBase: 0xb04, arenaAt: GEN5_HEAP_START_OFFSETS.W2, stockArena: 0x021fd0c0, arenaNeighbors: [0x0276dde0, 0x0214c4e4] },
} as const;

type NativeSites = { ram: number; arenaAt: number; arenaFloor: number; placementFloor: number; arenaNeighbors: readonly number[]; address: number; pointerOffsets: number[]; countAt: number; respawnCountAt: number };
export type HiddenItemTable = { overlayId: number; offset: number; flagBase: number; bytes: Uint8Array; sites?: NativeSites };
type TableState = { bytes: Uint8Array; offset: number; count: number; storage: "overlay" | "arm9" };

export async function loadHiddenItemTable(project: ProjectState): Promise<HiddenItemTable> {
  const romBytes = project.originalRomBytes ?? await loadActiveRomBytes();
  if (!romBytes) throw new Error("Reload the source ROM to edit hidden item positions.");
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const layout = dowsingLayout(rom);
  const info = getOverlayInfo(project, rom, layout.overlayId);
  if (!info || info.readOnlyReason) throw new Error("This ROM's Dowsing table is unavailable.");
  const bytes = getOverlayWorkingBytes(project, rom, layout.overlayId);
  const table = dowsingTable(project, rom, layout, info.ramAddress, bytes, projectOverlayTable(project, rom));
  readDowsingTable(project, table);
  return table;
}

function dowsingLayout(rom: NintendoDSRom) {
  const layout = LAYOUTS[rom.idCode as keyof typeof LAYOUTS];
  if (!layout || rom.data[0x1e] !== 0 || rom.arm9RamAddress !== 0x02004000) throw new Error("This ROM's Dowsing table layout is unsupported.");
  return layout;
}

function* mainRamOverlayRanges(overlays: Uint8Array) {
  for (let i = 0; i + 32 <= overlays.length; i += 32) {
    const start = readU32(overlays, i + 4);
    if (start >= 0x02000000 && start < 0x02400000) yield { id: readU32(overlays, i), start, end: start + readU32(overlays, i + 8) + readU32(overlays, i + 12) };
  }
}

function dowsingTable(project: ProjectState, rom: NintendoDSRom, layout: ReturnType<typeof dowsingLayout>, overlayBase: number, bytes: Uint8Array, overlays: Uint8Array): HiddenItemTable {
  const pointerOffsets = layout.pointers.map((address) => address - overlayBase);
  // The arena starts beyond the largest concurrently loadable main-RAM overlay.
  const arenaFloor = Math.max(layout.stockArena, ...Array.from(mainRamOverlayRanges(overlays), ({ end }) => end));
  const sites = {
    ram: rom.arm9RamAddress, arenaAt: layout.arenaAt, arenaFloor, arenaNeighbors: layout.arenaNeighbors, address: layout.address, pointerOffsets,
    // White 2's Five-Box storage hooks require the original PMC load address. Keep that window available to all PMC versions.
    placementFloor: rom.idCode === "IRDO" ? FIVE_BOX_PMC_LOAD_ADDRESS + PMC_OVERLAY_RESERVED_SIZE : 0,
    countAt: pointerOffsets[2] - 8, respawnCountAt: pointerOffsets[1] - (stockHiddenItemCount(project) === 177 ? 6 : 8),
  };
  return { overlayId: layout.overlayId, offset: layout.address - overlayBase, flagBase: layout.flagBase, bytes, sites };
}

/** Follow the live overlay's three consumers, including after an export or another placement. */
export function readDowsingTable(project: ProjectState, table: HiddenItemTable, overlay = project.overlays[table.overlayId] ?? table.bytes): TableState {
  const stock = stockHiddenItemCount(project);
  const sites = table.sites;
  if (!sites) return { bytes: overlay, offset: table.offset, count: Math.floor((overlay.length - table.offset) / HIDDEN_ITEM_ROW_BYTES), storage: "overlay" };

  const { pointerOffsets, countAt, respawnCountAt } = sites;
  const count = readU16(overlay, countAt) & 0xff;
  const address = readU32(overlay, pointerOffsets[0]);
  if (!stock || count < stock || count > MAX_HIDDEN_ITEM_COUNT ||
      pointerOffsets.some((at) => at < 0 || at + 4 > overlay.length || readU32(overlay, at) !== address) ||
      readU16(overlay, countAt) !== (0x2100 | count) ||
      readU16(overlay, countAt + 2) !== 0x8001 || readU16(overlay, countAt + 4) !== 0x4800 ||
      readU16(overlay, countAt + 6) !== 0x4770 ||
      readU16(overlay, respawnCountAt) !== (0x2c00 | count) ||
      (readU16(overlay, respawnCountAt + 2) & 0xff00) !== 0xd300) {
    throw new Error("This ROM's Dowsing table layout is unsupported.");
  }
  if (address === sites.address && count === stock && table.offset >= 0 && table.offset + count * HIDDEN_ITEM_ROW_BYTES <= overlay.length) {
    return { bytes: overlay, offset: table.offset, count, storage: "overlay" };
  }
  const offset = address - sites.ram;
  const marker = offset - HIDDEN_ITEM_ARENA_HEADER;
  if (readHiddenItemArenaBlock(project.arm9, marker) && readU32(project.arm9, sites.arenaAt) >= sites.ram + marker + HIDDEN_ITEM_ARENA_SIZE) {
    return { bytes: project.arm9, offset, count, storage: "arm9" };
  }
  throw new Error("This ROM's Dowsing table points to an unrecognized location.");
}

function stageFieldOverlay(project: ProjectState, table: HiddenItemTable, bytes: Uint8Array): void {
  project.overlays[table.overlayId] = bytes;
  project.patches ??= { dirtyOverlayIds: [] };
  if (!project.patches.dirtyOverlayIds.includes(table.overlayId)) project.patches.dirtyOverlayIds.push(table.overlayId);
}

export function stageDowsingTableBytes(project: ProjectState, table: HiddenItemTable, state: TableState, bytes: Uint8Array): void {
  if (state.storage === "overlay") stageFieldOverlay(project, table, bytes);
  else {
    project.arm9 = bytes;
    project.arm9Dirty = true;
  }
}

/** Prepare both native changes before placement touches the scripts or events. */
export function planDowsingAppend(project: ProjectState, table: HiddenItemTable, row: Uint8Array): () => void {
  const state = readDowsingTable(project, table);
  const sites = table.sites;
  if (!sites || state.count >= MAX_HIDDEN_ITEM_COUNT) throw new Error("The hidden item table has reached its limit.");
  if (row.length !== HIDDEN_ITEM_ROW_BYTES) throw new Error("Invalid Dowsing row size.");

  let offset = state.offset;
  let arm9: Uint8Array;
  if (state.storage === "overlay") {
    const arena = readU32(project.arm9, sites.arenaAt);
    if (readU32(project.arm9, sites.arenaAt - 4) !== sites.arenaNeighbors[0] || readU32(project.arm9, sites.arenaAt + 4) !== sites.arenaNeighbors[1]) {
      throw new Error("The ROM's ARM9 heap boundary has an unrecognized signature.");
    }
    const marker = align(Math.max(arena, sites.placementFloor) - sites.ram, 32);
    const newFloor = sites.ram + marker + HIDDEN_ITEM_ARENA_SIZE;
    const pmc = project.codeInjection?.pmc;
    const pmcEnd = pmc?.overlayBaseAddress === undefined ? 0 : pmc.overlayBaseAddress + pmcOverlayReservationForVersion(pmc.version);
    if (arena < Math.max(sites.arenaFloor, pmcEnd, sites.ram + project.arm9.length) || (arena & 3) || newFloor > 0x02400000) {
      throw new Error("The ROM's ARM9 arena has no verified space for an expanded hidden item table.");
    }
    arm9 = new Uint8Array(marker + HIDDEN_ITEM_ARENA_SIZE);
    arm9.set(project.arm9);
    offset = marker + HIDDEN_ITEM_ARENA_HEADER;
    writeHiddenItemArenaBlock(arm9, marker, state.bytes.subarray(state.offset, state.offset + state.count * HIDDEN_ITEM_ROW_BYTES));
    writeU32(arm9, sites.arenaAt, newFloor);
  } else arm9 = project.arm9.slice();

  arm9.set(row, offset + state.count * HIDDEN_ITEM_ROW_BYTES);
  const overlay = (project.overlays[table.overlayId] ?? table.bytes).slice();
  for (const at of sites.pointerOffsets) writeU32(overlay, at, sites.ram + offset);
  writeU16(overlay, sites.countAt, 0x2100 | (state.count + 1));
  writeU16(overlay, sites.respawnCountAt, 0x2c00 | (state.count + 1));

  return () => {
    project.arm9 = arm9;
    project.arm9Dirty = true;
    stageFieldOverlay(project, table, overlay);
  };
}

/** Earlier White 2 builds placed the table right at the then-current heap boundary. Move that known table if it occupies the fixed PMC window. */
export function planWhite2HiddenItemsOutsidePmc(project: ProjectState, rom: NintendoDSRom, reservationSize: number): {
  arm9: Uint8Array; overlayId: number; overlay: Uint8Array;
} | undefined {
  const marker = findHiddenItemArenaBlock(project.arm9);
  const ram = rom.arm9RamAddress;
  const base = FIVE_BOX_PMC_LOAD_ADDRESS - ram;
  if (rom.idCode !== "IRDO" || marker === undefined || marker < base || marker >= base + reservationSize ||
      marker + HIDDEN_ITEM_ARENA_SIZE !== project.arm9.length || project.arm9.subarray(base, marker).some(byte => byte !== 0)) return undefined;

  const layout = dowsingLayout(rom);
  const info = getOverlayInfo(project, rom, layout.overlayId);
  if (!info || info.readOnlyReason) return undefined;
  const table = dowsingTable(project, rom, layout, info.ramAddress, getOverlayWorkingBytes(project, rom, layout.overlayId), projectOverlayTable(project, rom));
  const state = readDowsingTable(project, table);
  if (state.storage !== "arm9" || state.offset !== marker + HIDDEN_ITEM_ARENA_HEADER) return undefined;
  const sites = table.sites!;
  const next = align(Math.max(base + PMC_OVERLAY_RESERVED_SIZE, sites.arenaFloor - ram, readU32(project.arm9, sites.arenaAt) - ram, project.arm9.length), 32);
  const end = next + HIDDEN_ITEM_ARENA_SIZE;
  if (ram + end >= 0x02400000) return undefined;
  const arm9 = new Uint8Array(end);
  arm9.set(project.arm9.subarray(0, marker));
  arm9.set(project.arm9.subarray(marker), next);
  writeU32(arm9, sites.arenaAt, ram + end);
  const overlay = (project.overlays[table.overlayId] ?? table.bytes).slice();
  for (const at of sites.pointerOffsets) writeU32(overlay, at, ram + next + HIDDEN_ITEM_ARENA_HEADER);
  return { arm9, overlayId: table.overlayId, overlay };
}

/** Check the final overlay images and RAM reservations, after every patch has had a chance to stage changes. */
export function validateHiddenItemExport(project: ProjectState, rom: NintendoDSRom, options: {
  nativeOverlayTable: Uint8Array;
  finalOverlayTable: Uint8Array;
  fileBytes: (fileId: number) => Uint8Array;
}): void {
  const marker = findHiddenItemArenaBlock(project.arm9);
  if (marker === undefined) return;
  const layout = dowsingLayout(rom);
  const { nativeOverlayTable, finalOverlayTable, fileBytes } = options;
  const reservations = [{ start: marker, end: marker + HIDDEN_ITEM_ARENA_SIZE, name: "the expanded hidden item table" }];
  for (let start = marker + HIDDEN_ITEM_ARENA_SIZE; start + 32 <= project.arm9.length; start += 32) {
    const end = readNativeArm9HelperEnd(project.arm9, start);
    if (end === undefined) continue;
    reservations.push({ start, end, name: "a native helper" });
    start = end - 32;
  }
  for (const overlay of mainRamOverlayRanges(finalOverlayTable)) {
    const overlap = reservations.find(({ start, end }) => overlay.start < rom.arm9RamAddress + end && overlay.end > rom.arm9RamAddress + start);
    if (overlap) throw new Error(`Overlay ${overlay.id} overlaps ${overlap.name} in ARM9.`);
  }
  if (readU32(project.arm9, layout.arenaAt) < rom.arm9RamAddress + project.arm9.length) {
    throw new Error("The ARM9 heap boundary overlaps the reserved hidden item data or a native helper.");
  }
  const overlay = loadOverlayTable(nativeOverlayTable, (_id, fileId) => fileBytes(fileId), new Set([layout.overlayId])).get(layout.overlayId);
  if (!overlay) throw new Error("The field overlay for the expanded hidden item table is missing.");
  const table = dowsingTable(project, rom, layout, overlay.ramAddress, overlay.data, nativeOverlayTable);
  const state = readDowsingTable(project, table, overlay.data);
  if (state.storage !== "arm9" || state.offset !== marker + HIDDEN_ITEM_ARENA_HEADER) {
    throw new Error("The field overlay no longer points to the expanded hidden item table.");
  }
}
