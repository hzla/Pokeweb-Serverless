import { readU16, writeU16 } from "../nds/binary";
import { findPairedTablePointer } from "./nativeRomData";
import { itemSpriteTableFromPointers } from "./itemSpriteTable";
import { recordFieldChange, recordGenericChange } from "./actionChangelog";
import { isGen4Project, type BaseVersion } from "./constants";
import { getMoveRecord, moveMatchesSearch, titleize, type FieldUpdateResult, type MoveRecord } from "./moveItemModel";
import type { ProjectState, RawRecord, ReadableRecord } from "./projectStore";

export type TmKind = "tm" | "hm";

export type TmState = {
  offset: number;
  byteLength: number;
  raw: RawRecord;
  readable: ReadableRecord;
  dirty: boolean;
};

export type TmEntry = {
  kind: TmKind;
  number: number;
  field: string;
  moveId: number;
  moveName: string;
  move?: MoveRecord;
};

const TM_OFFSETS: Partial<Record<BaseVersion, number>> = {
  D: 0xf84ec,
  P: 0xf84ec,
  Pt: 0xf0bfc,
  HG: 0x1000cc,
  SS: 0x1000cc,
  B: 0x9aaa0,
  W: 0x9aab8,
  B2: 0x8cc84,
  W2: 0x8ccb0,
};

const GEN4_TM_COUNT = 92;
const GEN4_HM_COUNT = 8;
const GEN5_TM_COUNT = 95;
const GEN5_HM_COUNT = 6;
const DPPt_HM_ANCHOR_MOVE_IDS = [15, 19, 57, 70, 432, 249, 127, 431] as const;
const HGSS_HM_ANCHOR_MOVE_IDS = [15, 19, 57, 70, 250, 249, 127, 431] as const;
const GEN5_HM_ANCHOR_MOVE_IDS = [15, 19, 57, 70, 127, 291] as const;
const TM_TABLE_NEARBY_SEARCH_RADIUS = 0x400;
const GEN5_TM_TABLE_POINTERS = {
  prefix: [0x02, 0x48, 0x61, 0x00, 0x40, 0x5a, 0x10, 0xbd, 0x6a, 0x02, 0x00, 0x00],
  suffix: [0x08, 0x4a, 0x00, 0x23, 0x59, 0x00, 0x51, 0x18],
  secondPrefix: [0x59, 0x1c, 0x09, 0x06, 0x0b, 0x0e, 0x06, 0x2b, 0xf2, 0xd3, 0x00, 0x20, 0x70, 0x47, 0xc0, 0x46],
  distance: 0x28,
};

const ITEM_GRAPHICS_ENTRY_SIZE = 4;
const ITEM_GRAPHICS_ANCHOR: Array<readonly [number, number]> = [
  [2, 3],
  [4, 5],
  [6, 7],
  [8, 9],
  [10, 11],
  [12, 13],
  [14, 15],
  [16, 17],
  [18, 19],
  [20, 19],
  [21, 22],
  [23, 22],
];

// Palette file indexes from Clean White's item icon archive/source item table.
const TM_TYPE_PALETTES: Partial<Record<string, number>> = {
  Normal: 402,
  Fighting: 398,
  Flying: 413,
  Poison: 403,
  Ground: 410,
  Rock: 412,
  Bug: 610,
  Ghost: 411,
  Steel: 408,
  Fire: 406,
  Water: 400,
  Grass: 405,
  Electric: 409,
  Psychic: 401,
  Ice: 404,
  Dragon: 399,
  Dark: 407,
};

/** The item palette that colours a TM disc for a move type ("Fire"), as the game's TM icons do. */
export function tmTypePalette(type: string): number | undefined {
  const key = Object.keys(TM_TYPE_PALETTES).find((name) => name.toLowerCase() === type.trim().toLowerCase());
  return key === undefined ? undefined : TM_TYPE_PALETTES[key];
}

export const TM_FIELDS = [
  ...Array.from({ length: 92 }, (_, index) => `tm_${index + 1}`),
  ...Array.from({ length: 6 }, (_, index) => `hm_${index + 1}`),
  ...Array.from({ length: 3 }, (_, index) => `tm_${index + 93}`),
] as const;

const GEN4_TM_FIELDS = [
  ...Array.from({ length: GEN4_TM_COUNT }, (_, index) => `tm_${index + 1}`),
  ...Array.from({ length: GEN4_HM_COUNT }, (_, index) => `hm_${index + 1}`),
] as const;

export function machineCountsForProject(project: ProjectState): { tm: number; hm: number; total: number; hmStart: number } {
  return isGen4Project(project)
    ? { tm: GEN4_TM_COUNT, hm: GEN4_HM_COUNT, total: GEN4_TM_COUNT + GEN4_HM_COUNT, hmStart: GEN4_TM_COUNT }
    : { tm: GEN5_TM_COUNT, hm: GEN5_HM_COUNT, total: GEN5_TM_COUNT + GEN5_HM_COUNT, hmStart: GEN4_TM_COUNT };
}

export function tmFieldsForProject(project: ProjectState): readonly string[] {
  return isGen4Project(project) ? GEN4_TM_FIELDS : TM_FIELDS;
}

export function parseTms(project: ProjectState, ramAddress = 0x02004000): TmState {
  const offset = locateTmTableOffset(project, ramAddress);
  if (offset === undefined) return { offset: -1, byteLength: 0, raw: {}, readable: {}, dirty: false };
  const raw: RawRecord = {};
  const readable: ReadableRecord = {};
  const fields = tmFieldsForProject(project);
  fields.forEach((field, index) => {
    raw[field] = readU16(project.arm9, offset + index * 2);
    readable[field] = moveName(project, raw[field]);
  });
  return {
    offset,
    byteLength: fields.length * 2,
    raw,
    readable,
    dirty: false,
  };
}

function locateTmTableOffset(project: ProjectState, ramAddress: number): number | undefined {
  const fallbackOffset = TM_OFFSETS[project.session.baseVersion];
  const maxMoveId = Math.max(project.texts.banks.moves?.length ?? 0, project.narcs.moves?.fileCount ?? 0) - 1;
  const counts = machineCountsForProject(project);
  const anchors = hmAnchorMoveIds(project);
  if (!isGen4Project(project)) {
    const pointed = findPairedTablePointer(project.arm9, ramAddress, GEN5_TM_TABLE_POINTERS,
      (offset) => offset >= 0 && offset % 2 === 0 && offset + counts.total * 2 <= project.arm9.length &&
        tmTableValuesArePlausible(project.arm9, offset, counts.total, maxMoveId, anchors));
    if (pointed) return pointed.offset;
  }
  if (fallbackOffset !== undefined) {
    const hmOffset = fallbackOffset + counts.hmStart * 2;
    if (fallbackOffset + counts.total * 2 <= project.arm9.length &&
        countHmAnchorMatches(project.arm9, hmOffset, anchors) >= anchors.length - 2 &&
        tmTableValuesArePlausible(project.arm9, fallbackOffset, counts.total, maxMoveId, anchors)) return fallbackOffset;
  }
  const nearbyOffset = fallbackOffset === undefined ? undefined : locateTmTableOffsetFromHmAnchor(project.arm9, counts, anchors, fallbackOffset, TM_TABLE_NEARBY_SEARCH_RADIUS, maxMoveId);
  if (nearbyOffset !== undefined) return nearbyOffset;
  return locateTmTableOffsetFromHmAnchor(project.arm9, counts, anchors, undefined, undefined, maxMoveId);
}

function locateTmTableOffsetFromHmAnchor(
  arm9: Uint8Array,
  counts: { hmStart: number; total: number },
  hmAnchorMoveIds: readonly number[],
  expectedOffset?: number,
  radius?: number,
  maxMoveId?: number,
): number | undefined {
  const tableLength = counts.total * 2;
  const hmAnchorLength = hmAnchorMoveIds.length * 2;
  const expectedHmOffset = expectedOffset === undefined ? undefined : expectedOffset + counts.hmStart * 2;
  const start = expectedHmOffset === undefined || radius === undefined ? 0 : Math.max(0, expectedHmOffset - radius);
  const end = expectedHmOffset === undefined || radius === undefined
    ? arm9.length - hmAnchorLength
    : Math.min(arm9.length - hmAnchorLength, expectedHmOffset + radius);
  let candidate: number | undefined;

  for (let hmOffset = start + (start % 2); hmOffset <= end; hmOffset += 2) {
    if (readU16(arm9, hmOffset) !== hmAnchorMoveIds[0]) continue;
    const tableOffset = hmOffset - counts.hmStart * 2;
    if (tableOffset < 0 || tableOffset + tableLength > arm9.length) continue;

    const matches = countHmAnchorMatches(arm9, hmOffset, hmAnchorMoveIds);
    if (matches < hmAnchorMoveIds.length) continue;
    if (!tmTableValuesArePlausible(arm9, tableOffset, counts.total, maxMoveId, hmAnchorMoveIds)) continue;

    if (candidate !== undefined) return undefined;
    candidate = tableOffset;
  }

  return candidate;
}

function countHmAnchorMatches(arm9: Uint8Array, hmOffset: number, hmAnchorMoveIds: readonly number[]): number {
  let matches = 0;
  hmAnchorMoveIds.forEach((moveId, index) => {
    if (readU16(arm9, hmOffset + index * 2) === moveId) matches += 1;
  });
  return matches;
}

function tmTableValuesArePlausible(arm9: Uint8Array, offset: number, count: number, maxMoveId: number | undefined, hmAnchorMoveIds: readonly number[]): boolean {
  if (maxMoveId === undefined || maxMoveId <= 0) return true;
  if (maxMoveId < Math.max(...hmAnchorMoveIds)) return true;
  let invalid = 0;
  for (let index = 0; index < count; index += 1) {
    const moveId = readU16(arm9, offset + index * 2);
    if (moveId <= 0 || moveId > maxMoveId) invalid += 1;
  }
  return invalid <= 2;
}

function hmAnchorMoveIds(project: ProjectState): readonly number[] {
  if (!isGen4Project(project)) return GEN5_HM_ANCHOR_MOVE_IDS;
  return project.session.baseRom === "HGSS" ? HGSS_HM_ANCHOR_MOVE_IDS : DPPt_HM_ANCHOR_MOVE_IDS;
}

export function ensureTms(project: ProjectState): TmState {
  project.tms ??= parseTms(project);
  return project.tms;
}

export function isTmTableEditable(project: ProjectState): boolean {
  const { offset, byteLength } = ensureTms(project);
  return offset >= 0 && byteLength > 0 && offset + byteLength <= project.arm9.length;
}

export function getTmEntries(project: ProjectState): TmEntry[] {
  const state = ensureTms(project);
  const counts = machineCountsForProject(project);
  return [
    ...Array.from({ length: counts.hm }, (_, index) => tmEntry(project, state, "hm", index + 1)),
    ...Array.from({ length: counts.tm }, (_, index) => tmEntry(project, state, "tm", index + 1)),
  ];
}

export function getTmNames(project: ProjectState): { tmNames: string[]; hmNames: string[] } {
  const state = ensureTms(project);
  const counts = machineCountsForProject(project);
  return {
    tmNames: Array.from({ length: counts.tm }, (_, index) => titleize(String(state.readable[`tm_${index + 1}`] ?? ""))),
    hmNames: Array.from({ length: counts.hm }, (_, index) => titleize(String(state.readable[`hm_${index + 1}`] ?? ""))),
  };
}

export function updateTmMove(project: ProjectState, field: string, inputValue: string): FieldUpdateResult {
  const fields = tmFieldsForProject(project);
  if (!fields.includes(field)) throw new Error(`Unsupported TM field: ${field}`);
  if (!isTmTableEditable(project)) throw new Error("The ROM's TM/HM table location is unverified.");
  const state = ensureTms(project);
  const before = state.readable[field];
  const rawValue = findMoveId(project, inputValue.trim());
  state.raw[field] = rawValue;
  state.readable[field] = moveName(project, rawValue);
  state.dirty = true;
  const index = fields.indexOf(field);
  writeU16(project.arm9, state.offset + index * 2, rawValue);
  try {
    syncTmIcon(project, field);
  } catch {
    // The explicit Sync Icons button reports table-location errors; TM edits should still apply.
  }
  recordFieldChange(project, "tms", "TM/HM Table", field.toUpperCase(), before, state.readable[field], { key: `tm:${field}` });
  return { value: titleize(String(state.readable[field])), rawValue };
}

export function syncAllTmIcons(project: ProjectState): number {
  if (!isTmTableEditable(project)) throw new Error("The ROM's TM/HM table location is unverified.");
  return tmFieldsForProject(project).reduce((count, field) => count + (syncTmIcon(project, field) ? 1 : 0), 0);
}

function syncTmIcon(project: ProjectState, field: string): boolean {
  if (isGen4Project(project)) return false;
  if (!tmFieldsForProject(project).includes(field)) throw new Error(`Unsupported TM field: ${field}`);
  const state = ensureTms(project);
  const itemId = tmFieldItemId(field);
  const moveId = state.raw[field];
  if (itemId === undefined || !project.narcs.moves?.rawFiles[moveId]?.length) return false;
  const tableOffset = itemSpriteTableFromPointers(project.arm9, project.session.baseVersion) ?? locateItemGraphicsTable(project.arm9);
  if (tableOffset === undefined) throw new Error("Unable to locate the item icon graphics table in ARM9");

  const move = getMoveRecord(project, moveId);
  const type = titleize(String(move.readable.type ?? ""));
  const paletteId = TM_TYPE_PALETTES[type];
  if (paletteId === undefined) return false;

  const paletteOffset = tableOffset + itemId * ITEM_GRAPHICS_ENTRY_SIZE + 2;
  if (paletteOffset + 2 > project.arm9.length) throw new Error(`TM item icon entry is outside ARM9: item ${itemId}`);
  if (readU16(project.arm9, paletteOffset) === paletteId) return false;
  writeU16(project.arm9, paletteOffset, paletteId);
  project.arm9Dirty = true;
  recordGenericChange(project, "tms", `${field.toUpperCase()} icon palette synced.`, "TM/HM Table", { key: `tm-icon:${field}` });
  return true;
}

export function tmMatchesSearch(entry: TmEntry, searchText: string, categories: Set<string>, types: Set<string>): boolean {
  if (entry.move) return moveMatchesSearch(entry.move, searchText, categories, types);
  const terms = searchTerms(searchText);
  if (terms.length === 0) return true;
  const haystack = JSON.stringify(entry).toLowerCase();
  return terms.some((term) => haystack.includes(term));
}

function tmEntry(project: ProjectState, state: TmState, kind: TmKind, number: number): TmEntry {
  const field = `${kind}_${number}`;
  const moveId = state.raw[field] ?? 0;
  const entry: TmEntry = {
    kind,
    number,
    field,
    moveId,
    moveName: titleize(String(state.readable[field] ?? moveName(project, moveId))),
  };
  if (project.narcs.moves && moveId >= 0 && moveId < project.narcs.moves.fileCount) {
    try {
      entry.move = getMoveRecord(project, moveId);
    } catch {
      entry.move = undefined;
    }
  }
  return entry;
}

function moveName(project: ProjectState, moveId: number): string {
  return project.texts.banks.moves?.[moveId] ?? `Move ${moveId}`;
}

function findMoveId(project: ProjectState, input: string): number {
  const moves = project.texts.banks.moves ?? [];
  const index = moves.findIndex((move) => move.toLowerCase() === input.toLowerCase());
  if (index < 0) throw new Error(`Unknown move: ${input}`);
  return index;
}

export function tmFieldItemId(field: string): number | undefined {
  const tm = /^tm_(\d+)$/u.exec(field);
  if (tm) {
    const number = Number(tm[1]);
    if (number >= 1 && number <= 92) return 327 + number;
    if (number >= 93 && number <= 95) return 525 + number;
    return undefined;
  }
  const hm = /^hm_(\d+)$/u.exec(field);
  if (hm) {
    const number = Number(hm[1]);
    if (number >= 1 && number <= 6) return 419 + number;
  }
  return undefined;
}

function locateItemGraphicsTable(arm9: Uint8Array): number | undefined {
  const anchor = encodeItemGraphicsAnchor();
  for (let offset = 0; offset + anchor.length <= arm9.length; offset += 1) {
    let matches = true;
    for (let index = 0; index < anchor.length; index += 1) {
      if (arm9[offset + index] !== anchor[index]) {
        matches = false;
        break;
      }
    }
    if (matches && offset >= ITEM_GRAPHICS_ENTRY_SIZE) return offset - ITEM_GRAPHICS_ENTRY_SIZE;
  }
  return undefined;
}

function encodeItemGraphicsAnchor(): Uint8Array {
  const out = new Uint8Array(ITEM_GRAPHICS_ANCHOR.length * ITEM_GRAPHICS_ENTRY_SIZE);
  ITEM_GRAPHICS_ANCHOR.forEach(([cgx, pal], index) => {
    writeU16(out, index * ITEM_GRAPHICS_ENTRY_SIZE, cgx);
    writeU16(out, index * ITEM_GRAPHICS_ENTRY_SIZE + 2, pal);
  });
  return out;
}

function searchTerms(searchText: string): string[] {
  return searchText
    .split(",")
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
}
