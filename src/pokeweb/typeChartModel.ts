import { findPairedTablePointer } from "./nativeRomData";
import { recordFieldChange } from "./actionChangelog";
import { TYPES } from "./constants";
import type { NarcStore, ProjectState } from "./projectStore";
import { STANDARD_GEN5_TYPE_CHART_BYTES, STANDARD_GEN6_TYPE_CHART_BYTES } from "./standardTypeCharts";

export const BW_TYPE_CHART_OVERLAY_ID = 93;
export const BW2_TYPE_CHART_OVERLAY_ID = 167;
/** @deprecated Prefer typeChartOverlayId(project) for version-aware code. */
export const TYPE_CHART_OVERLAY_ID = BW2_TYPE_CHART_OVERLAY_ID;
export const BW_TYPE_CHART_OFFSET = 0x0003a37c;
export const TYPE_CHART_OFFSET = 0x0003dc40;
export const BW_TYPE_CHART_FAIRY_FROST_OFFSET = 0x00001f80;
export const TYPE_CHART_FAIRY_FROST_OFFSET = 0x00001740;
export const TYPE_CHART_FAIRY_REDUX_OFFSET = 0x00000000;
export const TYPE_CHART_VANILLA_TYPE_COUNT = 17;
export const TYPE_CHART_FAIRY_TYPE_COUNT = 18;
export const TYPE_CHART_ROMFS_PATH = "type_chart.bin";
export const BLACK2UPGRADE_TYPE_CHART_ROMFS_PATH = "data/black2upgrade/type_chart.bin";
export const TYPE_CHART_TYPES = TYPES.slice(0, TYPE_CHART_VANILLA_TYPE_COUNT);
export const TYPE_EFFECTIVENESS_VALUES = [0, 2, 4, 8] as const;
const REFERENCE_CHART_PATH = "reference:type_chart";

export type TypeEffectivenessValue = (typeof TYPE_EFFECTIVENESS_VALUES)[number];

export type TypeChartCell = {
  attackType: string;
  defendType: string;
  attackIndex: number;
  defendIndex: number;
  value: TypeEffectivenessValue;
  label: string;
};

export function ensureTypeChartStore(project: ProjectState): void {
  const existing = project.narcs.type_chart;
  const length = existing?.rawFiles[0]?.length ?? 0;
  if (length === STANDARD_GEN5_TYPE_CHART_BYTES.length || length >= STANDARD_GEN6_TYPE_CHART_BYTES.length) return;
  if (existing?.dirty.size) throw new Error("Reconnect the source ROM to read the saved type chart.");
  project.narcs.type_chart = createTypeChartStore(project, project.overlays[typeChartOverlayId(project)]);
}

export function createRomFsTypeChartStore(fileId: number, bytes: Uint8Array, sourcePath = TYPE_CHART_ROMFS_PATH): NarcStore {
  const length = bytes.length === STANDARD_GEN5_TYPE_CHART_BYTES.length ? bytes.length : STANDARD_GEN6_TYPE_CHART_BYTES.length;
  if (bytes.length < length || bytes.subarray(0, length).some((byte) => !isEffectivenessByte(byte))) {
    throw new Error(`Could not locate a type chart in ${sourcePath}.`);
  }
  return {
    name: "type_chart",
    fileId,
    sourcePath,
    fileCount: 1,
    rawFiles: [bytes.slice()],
    records: new Map(),
    dirty: new Set(),
  };
}

export function createTypeChartStore(project: ProjectState, overlay?: Uint8Array, ramAddress?: number): NarcStore {
  const { offset, typeCount, verified } = overlayTypeChartLayout(project, overlay, ramAddress);
  project.session.fairy = typeCount === TYPE_CHART_FAIRY_TYPE_COUNT;
  const reference = project.session.fairy ? STANDARD_GEN6_TYPE_CHART_BYTES : STANDARD_GEN5_TYPE_CHART_BYTES;
  return {
    name: "type_chart",
    fileId: -1,
    sourcePath: offset === undefined ? REFERENCE_CHART_PATH : verified
      ? typeChartSourcePath(project, offset) : `${REFERENCE_CHART_PATH}@0x${offset.toString(16)}`,
    fileCount: 1,
    rawFiles: [overlay && offset !== undefined ? overlay.slice(offset, offset + reference.length) : reference.slice()],
    records: new Map(),
    dirty: new Set(),
  };
}

export function isReferenceTypeChartStore(store: NarcStore | undefined): boolean {
  return store?.name === "type_chart" && (store.sourcePath === REFERENCE_CHART_PATH || store.sourcePath.startsWith(`${REFERENCE_CHART_PATH}@`));
}

export function typeChartReadOnlyReason(project: ProjectState): string | undefined {
  ensureTypeChartStore(project);
  const store = project.narcs.type_chart;
  if (isReferenceTypeChartStore(store)) {
    return store?.sourcePath === REFERENCE_CHART_PATH
      ? "Read-only standard chart. Pokeweb could not locate the ROM's type chart."
      : "Read-only chart preview. Pokeweb could not verify that the game uses this table.";
  }
  if (isRomFsTypeChartStore(store)) return undefined;
  const id = typeChartOverlayId(project);
  const overlay = project.overlays[id];
  const match = new RegExp(`^overlay${id}:type_chart@0x([0-9a-f]+)$`, "u").exec(store?.sourcePath ?? "");
  if (overlay && match && isPlausibleTypeChartAt(overlay, Number.parseInt(match[1], 16), typeChartTypeCount(project))) return undefined;
  return "Read-only chart. Reconnect the source ROM to verify the chart location.";
}

export function getTypeChart(project: ProjectState): TypeChartCell[] {
  ensureTypeChartStore(project);
  const types = getTypeChartTypes(project);
  const bytes = project.narcs.type_chart?.rawFiles[0] ?? new Uint8Array();
  const cells: TypeChartCell[] = [];
  types.forEach((attackType, attackIndex) => {
    types.forEach((defendType, defendIndex) => {
      const value = normalizeEffectiveness(bytes[typeChartOffset(attackIndex, defendIndex, types.length)] ?? 4);
      cells.push({
        attackType,
        defendType,
        attackIndex,
        defendIndex,
        value,
        label: effectivenessLabel(value),
      });
    });
  });
  return cells;
}

export function getTypeChartValue(project: ProjectState, attackIndex: number, defendIndex: number): TypeEffectivenessValue {
  ensureTypeChartStore(project);
  const typeCount = getTypeChartTypes(project).length;
  const bytes = project.narcs.type_chart?.rawFiles[0] ?? new Uint8Array();
  return normalizeEffectiveness(bytes[typeChartOffset(attackIndex, defendIndex, typeCount)] ?? 4);
}

export function updateTypeChartValue(project: ProjectState, attackIndex: number, defendIndex: number, value: TypeEffectivenessValue): void {
  const readOnlyReason = typeChartReadOnlyReason(project);
  if (readOnlyReason) throw new Error(readOnlyReason);
  const types = getTypeChartTypes(project);
  if (!TYPE_EFFECTIVENESS_VALUES.includes(value)) throw new Error(`Unsupported type effectiveness value: ${value}`);
  if (!Number.isInteger(attackIndex) || attackIndex < 0 || attackIndex >= types.length) throw new Error(`Attack type index out of range: ${attackIndex}`);
  if (!Number.isInteger(defendIndex) || defendIndex < 0 || defendIndex >= types.length) throw new Error(`Defend type index out of range: ${defendIndex}`);
  const store = project.narcs.type_chart;
  if (!store) return;
  const bytes = store.rawFiles[0]?.slice() ?? new Uint8Array(types.length * types.length);
  const offset = typeChartOffset(attackIndex, defendIndex, types.length);
  const before = normalizeEffectiveness(bytes[offset] ?? 4);
  bytes[offset] = value;
  store.rawFiles[0] = bytes;
  recordFieldChange(project, "type_chart", "Type Chart", `${types[attackIndex]} vs ${types[defendIndex]}`, effectivenessLabel(before), effectivenessLabel(value), {
    key: `type-chart:${attackIndex}:${defendIndex}`,
  });
  store.dirty.add(0);
}

export function effectivenessLabel(value: TypeEffectivenessValue): string {
  if (value === 0) return "0x";
  if (value === 2) return "0.5x";
  if (value === 8) return "2x";
  return "1x";
}

export function getTypeChartTypes(project: ProjectState): string[] {
  return TYPES.slice(0, typeChartTypeCount(project));
}

export function typeChartTypeCount(project: ProjectState): number {
  const storeLength = project.narcs.type_chart?.rawFiles[0]?.length ?? 0;
  if (storeLength >= TYPE_CHART_FAIRY_TYPE_COUNT ** 2) return TYPE_CHART_FAIRY_TYPE_COUNT;
  if (storeLength === TYPE_CHART_VANILLA_TYPE_COUNT ** 2) return TYPE_CHART_VANILLA_TYPE_COUNT;
  return overlayTypeChartLayout(project, project.overlays[typeChartOverlayId(project)]).typeCount;
}

export function typeChartTableLength(project: ProjectState): number {
  const typeCount = typeChartTypeCount(project);
  return typeCount * typeCount;
}

export function typeChartOverlayId(project: Pick<ProjectState, "session">): number {
  return project.session.baseRom === "BW" ? BW_TYPE_CHART_OVERLAY_ID : BW2_TYPE_CHART_OVERLAY_ID;
}

export function typeChartTableOffset(project: ProjectState, overlay: Uint8Array, ramAddress?: number): number {
  const store = project.narcs.type_chart;
  const { offset, typeCount, verified } = overlayTypeChartLayout(project, overlay, ramAddress);
  if (!verified || offset === undefined || isReferenceTypeChartStore(store)) {
    throw new Error("The ROM's type chart location is unverified.");
  }
  if (store?.dirty.size && store.rawFiles[0]?.length !== typeCount * typeCount) {
    throw new Error("Saved type chart edits use a different table size.");
  }
  if (store?.dirty.size && store.sourcePath.includes("@") && store.sourcePath !== typeChartSourcePath(project, offset)) {
    throw new Error("Saved type chart edits use a different overlay offset.");
  }
  return offset;
}

function overlayTypeChartLayout(project: ProjectState, overlay?: Uint8Array, ramAddress?: number): { offset?: number; typeCount: number; verified?: true } {
  const { baseRom, fairy } = project.session;
  const vanillaOffset = baseRom === "BW" ? BW_TYPE_CHART_OFFSET : TYPE_CHART_OFFSET;
  if (overlay?.length) {
    const fairyOffset = detectKnownFairyTypeChartOffset(overlay, baseRom);
    if (fairyOffset !== undefined) return { offset: fairyOffset, typeCount: TYPE_CHART_FAIRY_TYPE_COUNT, verified: true };
    const pointers = ramAddress === undefined ? [] : [TYPE_CHART_VANILLA_TYPE_COUNT, TYPE_CHART_FAIRY_TYPE_COUNT].flatMap(typeCount => {
      const pattern = { ...TYPE_CHART_POINTERS,
        secondPrefix: [0x1b, 0x06, 0x1b, 0x0e, typeCount, 0x2b, 0xf0, 0xd3, 0x10, 0x1c, 0x30, 0xbc, 0x70, 0x47, 0xc0, 0x46] };
      const result = findPairedTablePointer(overlay, ramAddress, pattern, (offset, literal) =>
        isPlausibleTypeChartAt(overlay, offset, typeCount) &&
        (typeCount === TYPE_CHART_VANILLA_TYPE_COUNT ||
          FAIRY_TYPE_CHART_INDEX.every((byte, index) => overlay[literal - 0x40 + index] === byte)));
      return result ? [{ ...result, typeCount }] : [];
    });
    if (pointers.length === 1 && pointers[0].offset !== undefined) {
      return { ...pointers[0], verified: true };
    }
    if (!pointers.length && isPlausibleTypeChartAt(overlay, vanillaOffset, TYPE_CHART_VANILLA_TYPE_COUNT)) {
      return { offset: vanillaOffset, typeCount: TYPE_CHART_VANILLA_TYPE_COUNT, verified: true };
    }
    // A standard chart at an unknown location does not establish what the game reads.
    const relocatedFairy = findRelocatedTypeChart(overlay, STANDARD_GEN6_TYPE_CHART_BYTES);
    if (relocatedFairy !== undefined) return { offset: relocatedFairy, typeCount: TYPE_CHART_FAIRY_TYPE_COUNT };
    if (!fairy && !detectFairyTypeUsage(project)) {
      return { offset: findRelocatedTypeChart(overlay, STANDARD_GEN5_TYPE_CHART_BYTES), typeCount: TYPE_CHART_VANILLA_TYPE_COUNT };
    }
  }
  return { typeCount: fairy || detectFairyTypeUsage(project) ? TYPE_CHART_FAIRY_TYPE_COUNT : TYPE_CHART_VANILLA_TYPE_COUNT };
}

export function detectFairyTypeUsage(project: ProjectState): boolean {
  const fairyTypeId = TYPES.indexOf("Fairy");
  if (fairyTypeId < 0) return false;

  const personal = project.narcs.personal;
  const personalRecordLength = project.formats.personal?.reduce((total, [size]) => total + size, 0);
  if (personal?.rawFiles.some((file) => file.length > 7 &&
    (!personalRecordLength || file.length === personalRecordLength) &&
    (file[6] === fairyTypeId || file[7] === fairyTypeId))) return true;

  const moves = project.narcs.moves;
  return moves?.rawFiles.some((file) => file.length > 0 && file[0] === fairyTypeId) ?? false;
}

export function isRomFsTypeChartStore(store: NarcStore | undefined): boolean {
  return store?.name === "type_chart" &&
    (store.sourcePath === TYPE_CHART_ROMFS_PATH || store.sourcePath === BLACK2UPGRADE_TYPE_CHART_ROMFS_PATH);
}

function typeChartOffset(attackIndex: number, defendIndex: number, typeCount: number): number {
  return attackIndex * typeCount + defendIndex;
}

function normalizeEffectiveness(value: number): TypeEffectivenessValue {
  if (value === 0 || value === 2 || value === 8) return value;
  return 4;
}

function typeChartSourcePath(project: ProjectState, offset: number): string {
  return `overlay${typeChartOverlayId(project)}:type_chart@0x${offset.toString(16)}`;
}

export function detectKnownFairyTypeChartOffset(overlay: Uint8Array, baseRom: ProjectState["session"]["baseRom"]): number | undefined {
  const knownOffsets = baseRom === "BW"
    ? [BW_TYPE_CHART_FAIRY_FROST_OFFSET]
    : [TYPE_CHART_FAIRY_FROST_OFFSET, TYPE_CHART_FAIRY_REDUX_OFFSET];
  return knownOffsets.find((offset) => isPlausibleTypeChartAt(overlay, offset, TYPE_CHART_FAIRY_TYPE_COUNT));
}

function isPlausibleTypeChartAt(overlay: Uint8Array, offset: number, typeCount: number): boolean {
  const length = typeCount * typeCount;
  if (offset < 0 || offset + length > overlay.length) return false;
  let hasNotEffective = false;
  let hasNotVeryEffective = false;
  let hasEffective = false;
  let hasSuperEffective = false;
  for (let i = 0; i < length; i += 1) {
    const value = overlay[offset + i] ?? -1;
    if (!isEffectivenessByte(value)) return false;
    if (value === 0) hasNotEffective = true;
    else if (value === 2) hasNotVeryEffective = true;
    else if (value === 4) hasEffective = true;
    else if (value === 8) hasSuperEffective = true;
  }
  return hasEffective && hasNotEffective && hasNotVeryEffective && hasSuperEffective;
}

// The effectiveness reader and the matchup enumerator use the same chart.
const TYPE_CHART_POINTERS = {
  prefix: [0x03, 0x20, 0x70, 0x47, 0x04, 0x20, 0x70, 0x47, 0x00, 0x20, 0x70, 0x47],
  suffix: [0x78, 0xb5, 0x81, 0xb0, 0x0c, 0x1c, 0x00, 0xa9],
  distance: 0x138,
};

// movs r2, #18; muls r2, r0, r2; ldr r0, [pc, #0x38]; adds r0, r0, r2; ldrb r0, [r1, r0]
const FAIRY_TYPE_CHART_INDEX = [0x12, 0x22, 0x42, 0x43, 0x0e, 0x48, 0x80, 0x18, 0x08, 0x5c];

function findRelocatedTypeChart(overlay: Uint8Array, reference: Uint8Array): number | undefined {
  const first = reference.indexOf(0);
  const last = reference.lastIndexOf(0);
  const samples = [0, reference.length >> 2, reference.length >> 1, reference.length - 1]
    .filter((index) => reference[index] === 4);
  let bestOffset: number | undefined;
  let bestDifferences = Math.floor(reference.length / 12);
  for (const anchor of [first, last]) {
    for (let at = overlay.indexOf(0, anchor); at >= 0; at = overlay.indexOf(0, at + 1)) {
      const offset = at - anchor;
      if (offset + reference.length > overlay.length) break;
      if (anchor === last && overlay[offset + first] === 0) continue;
      if (samples.every((index) => overlay[offset + index] !== reference[index])) continue;
      let differences = 0;
      const chart = overlay.subarray(offset, offset + reference.length);
      if (!chart.every((byte, index) => isEffectivenessByte(byte) &&
        (byte === reference[index] || ++differences <= bestDifferences))) continue;
      if (bestOffset === undefined || differences < bestDifferences) {
        bestOffset = offset;
        bestDifferences = differences;
      } else if (offset !== bestOffset) {
        // An equally good candidate is too ambiguous even for a ROM-derived preview.
        bestOffset = -1;
      }
    }
  }
  if (bestOffset === -1 || bestOffset === undefined) return undefined;
  return isPlausibleTypeChartAt(overlay, bestOffset, Math.sqrt(reference.length)) ? bestOffset : undefined;
}

function isEffectivenessByte(value: number): value is TypeEffectivenessValue {
  return value === 0 || value === 2 || value === 4 || value === 8;
}
