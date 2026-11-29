import { readU16, writeU16 } from "../nds/binary";
import { recordFieldChange, recordGenericChange } from "./actionChangelog";
import type { NarcName } from "./constants";
import { markDirty, type NarcStore, type ProjectState } from "./projectStore";
import type { Gen5TextEntry } from "./text";
import { commitTextBank, getTextBank } from "./textModel";

const TRAINER_TEXT_BANK_ID = 381;

export const TRAINER_TEXT_TYPES = [
  [0, "Pre Bttl"],
  [1, "Bttl - After Loss"],
  [2, "Fld - After Loss"],
  [3, "Pre Bttl Dbls 1"],
  [5, "Fld - After Loss Dbls 1"],
  [6, "Reject Dbls 1"],
  [7, "Pre Bttl Dbls 2"],
  [9, "Fld - After Loss Dbls 2"],
  [10, "Reject Dbls 2"],
  [13, "Before Heal"],
  [14, "After Heal"],
  [15, "Fld - Before Item"],
  [16, "Fld - After Loss (Item)"],
  [17, "After 1st Hit (Non KO)"],
  [19, "Last Pok"],
  [20, "Last Pok Less than 1/2 HP"],
  [24, "Reject Triple"],
] as const;

type TrainerTextStores = {
  lineTableName: NarcName;
  lineTableStore: NarcStore;
  offsetName: NarcName;
  offsetStore: NarcStore;
};

type TrainerTextTableRow = {
  trainerId: number;
  typeId: number;
};

type TrainerTextTableCacheEntry = {
  lineBytes: Uint8Array;
  offsetBytes: Uint8Array;
  rows: TrainerTextTableRow[];
  offsets: number[];
};

const trainerTextTableCache = new WeakMap<ProjectState, TrainerTextTableCacheEntry>();

export type TrainerTextLine = {
  typeId: number;
  label: string;
  bankIndex?: number;
  entryIndex: number;
  value: string;
  exists: boolean;
};

export function hasTrainerTextSupport(project: ProjectState): boolean {
  return project.session.baseRom === "BW2" && Boolean(resolveTrainerTextStores(project)) && getTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID).length > 0;
}

export function getTrainerTextLines(project: ProjectState, trainerId: number): TrainerTextLine[] {
  const context = getTrainerTextContext(project, trainerId);
  if (!context) return [];
  const byType = new Map<number, { entryIndex: number; value: string }>();
  for (const entryIndex of context.entryIndexes) {
    const typeId = context.rows[entryIndex]?.typeId;
    if (typeId === undefined) continue;
    byType.set(typeId, { entryIndex, value: context.bank[entryIndex]?.[1] ?? "" });
  }
  const insertIndex = context.startIndex + context.entryIndexes.length;
  return TRAINER_TEXT_TYPES.map(([typeId, label]) => {
    const existing = byType.get(typeId);
    return {
      typeId,
      label,
      bankIndex: existing?.entryIndex,
      entryIndex: existing?.entryIndex ?? insertIndex,
      value: existing?.value ?? "",
      exists: existing !== undefined,
    };
  });
}

export function updateTrainerText(project: ProjectState, trainerId: number, typeId: number, value: string): TrainerTextLine[] {
  const context = getTrainerTextContext(project, trainerId);
  if (!context) throw new Error("Trainer text data is not loaded");
  const existingIndex = context.entryIndexes.find((entryIndex) => context.rows[entryIndex]?.typeId === typeId);
  const nextValue = value.trim();
  if (project.session.romProfile === "boundlessBlack" && (existingIndex === undefined || nextValue === "")) {
    throw new Error("Boundless Black supports editing existing trainer dialogue lines.");
  }

  if (existingIndex !== undefined) {
    const before = context.bank[existingIndex]?.[1] ?? "";
    if (nextValue === "") {
      deleteTrainerText(project, context, trainerId, existingIndex);
      recordFieldChange(project, "trainer_text", trainerTextSubject(trainerId), trainerTextLabel(typeId), before, "", {
        key: `trainer-text:${trainerId}:${typeId}`,
      });
    }
    else {
      context.bank[existingIndex][1] = nextValue;
      commitTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
      recordFieldChange(project, "trainer_text", trainerTextSubject(trainerId), trainerTextLabel(typeId), before, nextValue, {
        key: `trainer-text:${trainerId}:${typeId}`,
      });
    }
  } else if (nextValue !== "") {
    insertTrainerText(project, context, trainerId, typeId, nextValue);
    recordFieldChange(project, "trainer_text", trainerTextSubject(trainerId), trainerTextLabel(typeId), "", nextValue, {
      key: `trainer-text:${trainerId}:${typeId}`,
    });
  }

  return getTrainerTextLines(project, trainerId);
}

export function addTrainerTextFromTemplate(project: ProjectState, trainerId: number, templateTrainerId: number): void {
  if (!hasTrainerTextSupport(project)) return;
  const stores = resolveTrainerTextStores(project);
  if (!stores) return;

  const rows = parseLineTable(stores.lineTableStore.rawFiles[0] ?? new Uint8Array());
  const offsets = parseOffsets(stores.offsetStore.rawFiles[0] ?? new Uint8Array());
  const bank = getTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
  const sourceEntries = rows
    .map((row, entryIndex) => ({ row, entryIndex, text: bank[entryIndex] }))
    .filter((entry) => entry.row.trainerId === templateTrainerId && entry.text !== undefined);

  const insertIndex = rows.length;
  while (offsets.length <= trainerId) offsets.push(insertIndex * 4);
  offsets[trainerId] = insertIndex * 4;

  for (const source of sourceEntries) {
    rows.push({ trainerId, typeId: source.row.typeId });
    bank.push([`0_${bank.length}`, source.text[1], source.text[2] ?? 0]);
  }

  renumberBank(bank);
  commitRawTrainerTextTables(project, stores, rows, offsets);
  commitTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
  recordGenericChange(project, "trainer_text", `Trainer ${trainerId} text copied from trainer ${templateTrainerId}.`, trainerTextSubject(trainerId), {
    key: `trainer-text-template:${trainerId}`,
  });
}

/** Prepare a tail removal so no surviving trainer's dialogue index moves. */
export function prepareTrainerTextRemoval(project: ProjectState, trainerId: number): (() => void) | undefined {
  if (project.session.baseRom !== "BW2") return;
  const stores = resolveTrainerTextStores(project);
  if (!stores) return;
  const { rows, offsets } = parsedTrainerTextTables(project, stores);
  const start = rows.findIndex((row) => row.trainerId === trainerId);
  if (offsets.length <= trainerId && start < 0) return;
  if (offsets.length !== trainerId + 1 || (start >= 0 && rows.slice(start).some((row) => row.trainerId !== trainerId))) {
    throw new Error("This trainer's dialogue is not at the end of the dialogue table.");
  }
  const bank = getTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
  if (start >= 0 && bank.length !== rows.length) throw new Error("The trainer dialogue bank and table have different lengths.");
  const offsetsWithoutTrainer = offsets.slice(0, trainerId);
  return () => {
    if (start < 0) {
      commitRawTrainerTextTables(project, stores, rows, offsetsWithoutTrainer);
      return;
    }
    const end = rows.length * 4;
    const remainingOffsets = offsetsWithoutTrainer.map((offset) => offset <= end ? Math.min(offset, start * 4) : offset);
    bank.length = start;
    commitRawTrainerTextTables(project, stores, rows.slice(0, start), remainingOffsets);
    commitTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
  };
}

function getTrainerTextContext(project: ProjectState, trainerId: number):
  | {
      stores: TrainerTextStores;
      rows: TrainerTextTableRow[];
      offsets: number[];
      bank: Gen5TextEntry[];
      startIndex: number;
      startOffset: number;
      entryIndexes: number[];
    }
  | undefined {
  if (project.session.baseRom !== "BW2") return undefined;
  const stores = resolveTrainerTextStores(project);
  if (!stores) return undefined;
  const { rows, offsets } = parsedTrainerTextTables(project, stores);
  const bank = getTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
  let startOffset = offsets[trainerId];
  let startIndex = startOffset === undefined ? -1 : Math.floor(startOffset / 4);
  if (startIndex < 0 || rows[startIndex]?.trainerId !== trainerId) startIndex = rows.findIndex((row) => row.trainerId === trainerId);
  if (startIndex < 0) {
    startIndex = insertionIndexForMissingTrainer(rows, offsets, trainerId);
    startOffset = startIndex * 4;
  } else {
    startOffset = startIndex * 4;
  }
  const entryIndexes: number[] = [];
  for (let index = startIndex; index < rows.length && rows[index]?.trainerId === trainerId; index += 1) entryIndexes.push(index);
  return { stores, rows, offsets, bank, startIndex, startOffset, entryIndexes };
}

function parsedTrainerTextTables(project: ProjectState, stores: TrainerTextStores): Pick<TrainerTextTableCacheEntry, "rows" | "offsets"> {
  const lineBytes = stores.lineTableStore.rawFiles[0] ?? new Uint8Array();
  const offsetBytes = stores.offsetStore.rawFiles[0] ?? new Uint8Array();
  const cached = trainerTextTableCache.get(project);
  if (cached?.lineBytes === lineBytes && cached.offsetBytes === offsetBytes) return cached;

  const next: TrainerTextTableCacheEntry = {
    lineBytes,
    offsetBytes,
    rows: parseLineTable(lineBytes),
    offsets: parseOffsets(offsetBytes),
  };
  trainerTextTableCache.set(project, next);
  return next;
}

function insertTrainerText(
  project: ProjectState,
  context: NonNullable<ReturnType<typeof getTrainerTextContext>>,
  trainerId: number,
  typeId: number,
  value: string,
): void {
  const insertIndex = context.startIndex + context.entryIndexes.length;
  const insertOffset = insertIndex * 4;
  context.rows.splice(insertIndex, 0, { trainerId, typeId });
  context.offsets[trainerId] = context.entryIndexes.length === 0 ? insertOffset : context.startOffset;
  bumpOffsetsAtOrAfter(context.offsets, insertOffset, 4, trainerId);
  context.bank.splice(insertIndex, 0, [`0_${insertIndex}`, value, 0]);
  renumberBank(context.bank);
  commitTrainerTextTables(project, context);
}

function deleteTrainerText(project: ProjectState, context: NonNullable<ReturnType<typeof getTrainerTextContext>>, trainerId: number, entryIndex: number): void {
  const deleteOffset = entryIndex * 4;
  context.rows.splice(entryIndex, 1);
  context.bank.splice(entryIndex, 1);
  bumpOffsetsAfter(context.offsets, deleteOffset, -4);
  if (!context.rows.some((row) => row.trainerId === trainerId)) context.offsets[trainerId] = context.startIndex * 4;
  renumberBank(context.bank);
  commitTrainerTextTables(project, context);
}

function commitTrainerTextTables(project: ProjectState, context: NonNullable<ReturnType<typeof getTrainerTextContext>>): void {
  commitRawTrainerTextTables(project, context.stores, context.rows, context.offsets);
  commitTextBank(project, "message_texts", TRAINER_TEXT_BANK_ID);
}

function commitRawTrainerTextTables(project: ProjectState, stores: TrainerTextStores, rows: TrainerTextTableRow[], offsets: number[]): void {
  stores.lineTableStore.rawFiles[0] = serializeLineTable(rows);
  stores.lineTableStore.records.clear();
  markDirty(project, stores.lineTableName, 0);

  stores.offsetStore.rawFiles[0] = serializeOffsets(offsets);
  stores.offsetStore.records.clear();
  markDirty(project, stores.offsetName, 0);
}

function resolveTrainerTextStores(project: ProjectState): TrainerTextStores | undefined {
  const candidates: Array<[NarcName, NarcStore | undefined]> = [
    ["trtext_table", project.narcs.trtext_table],
    ["trtext_offsets", project.narcs.trtext_offsets],
  ];
  const loaded = candidates.filter((candidate): candidate is [NarcName, NarcStore] => Boolean(candidate[1]));
  if (loaded.length < 2) return undefined;

  const lineTable = loaded.find(([, store]) => store.sourcePath === "a/0/8/9") ?? loaded.find(([name]) => name === "trtext_table");
  const offsetTable = loaded.find(([, store]) => store.sourcePath === "a/0/9/0") ?? loaded.find(([name]) => name === "trtext_offsets");
  if (!lineTable || !offsetTable || lineTable[0] === offsetTable[0]) return undefined;
  return {
    lineTableName: lineTable[0],
    lineTableStore: lineTable[1],
    offsetName: offsetTable[0],
    offsetStore: offsetTable[1],
  };
}

function parseLineTable(bytes: Uint8Array): TrainerTextTableRow[] {
  const rows: TrainerTextTableRow[] = [];
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) {
    rows.push({ trainerId: readU16(bytes, offset), typeId: readU16(bytes, offset + 2) });
  }
  return rows;
}

function serializeLineTable(rows: TrainerTextTableRow[]): Uint8Array {
  const out = new Uint8Array(rows.length * 4);
  rows.forEach((row, index) => {
    writeU16(out, index * 4, row.trainerId);
    writeU16(out, index * 4 + 2, row.typeId);
  });
  return out;
}

function parseOffsets(bytes: Uint8Array): number[] {
  const offsets: number[] = [];
  for (let offset = 0; offset + 2 <= bytes.length; offset += 2) offsets.push(readU16(bytes, offset));
  return offsets;
}

function serializeOffsets(offsets: number[]): Uint8Array {
  const out = new Uint8Array(offsets.length * 2);
  offsets.forEach((offset, index) => writeU16(out, index * 2, Math.max(0, offset)));
  return out;
}

function bumpOffsetsAfter(offsets: number[], currentOffset: number, delta: number): void {
  offsets.forEach((offset, index) => {
    if (offset > currentOffset) offsets[index] = Math.max(0, offset + delta);
  });
}

function bumpOffsetsAtOrAfter(offsets: number[], currentOffset: number, delta: number, pinnedTrainerId: number): void {
  offsets.forEach((offset, index) => {
    if (index !== pinnedTrainerId && offset >= currentOffset) offsets[index] = Math.max(0, offset + delta);
  });
}

function insertionIndexForMissingTrainer(rows: TrainerTextTableRow[], offsets: number[], trainerId: number): number {
  for (let nextTrainer = trainerId + 1; nextTrainer < offsets.length; nextTrainer += 1) {
    if (offsets[nextTrainer] !== undefined) return Math.floor(offsets[nextTrainer] / 4);
  }
  return rows.length;
}

function renumberBank(bank: Gen5TextEntry[]): void {
  bank.forEach((entry, index) => {
    entry[0] = `0_${index}`;
  });
}

function trainerTextSubject(trainerId: number): string {
  return `Trainer ${trainerId}`;
}

function trainerTextLabel(typeId: number): string {
  return TRAINER_TEXT_TYPES.find(([id]) => id === typeId)?.[1] ?? `Text type ${typeId}`;
}
