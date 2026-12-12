import { readU16, writeU16 } from "../nds/binary";
import { recordFieldChange } from "./actionChangelog";
import { addOverworldEntity, deleteOverworldEntity, updateOverworldField, type OverworldFurniture, type OverworldScene } from "./overworldModel";
import { decodeRecord, markDirty, type ProjectState } from "./projectStore";
import { appendHiddenItemScript, FIRST_HIDDEN_ITEM_SCRIPT as FIRST_SCRIPT, hiddenItemReward, MAX_HIDDEN_ITEM_COUNT, readHiddenItemScript, sharedHiddenItemBytecode, stockHiddenItemCount, type HiddenItemReward } from "./hiddenItemScript";
import { resolveScriptId } from "./scriptIdModel";
import { HIDDEN_ITEM_ROW_BYTES } from "./hiddenItemArena";
import { planDowsingAppend, readDowsingTable, stageDowsingTableBytes, type HiddenItemTable } from "./hiddenItemDowsing";
import { checkItemFlag, usedEventFlags } from "./overworldShortcutModel";

export const HIDDEN_ITEM_EVENT_TYPE = 2;
export { hiddenItemReward, type HiddenItemReward } from "./hiddenItemScript";

function checkReward(itemId: number, quantity: number): void {
  if (!Number.isInteger(itemId) || itemId < 1 || itemId > 0xffff) throw new Error("Choose an item.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 0xffff) throw new Error("Enter a quantity from 1 to 65,535.");
}

function writeReward(project: ProjectState, entry: NonNullable<ReturnType<typeof readHiddenItemScript>>, itemId: number, quantity: number): boolean {
  if (entry.reward.itemId === itemId && entry.reward.quantity === quantity) return false;
  const bytes = entry.bytes.slice();
  writeU16(bytes, entry.start + 6, itemId);
  writeU16(bytes, entry.start + 12, quantity);
  const scripts = project.narcs.scripts!;
  scripts.rawFiles[entry.fileId] = bytes;
  scripts.records.delete(entry.fileId);
  markDirty(project, "scripts", entry.fileId);
  const subject = `Hidden item ${entry.reward.scriptId}`;
  const key = `hidden-item:${entry.reward.scriptId}`;
  recordFieldChange(project, "scripts", subject, "Item", entry.reward.itemId, itemId, { key: `${key}:item` });
  recordFieldChange(project, "scripts", subject, "Quantity", entry.reward.quantity, quantity, { key: `${key}:quantity` });
  return true;
}

export function replaceHiddenItemReward(project: ProjectState, overworldId: number, index: number, itemId: number, quantity: number): boolean {
  checkReward(itemId, quantity);
  const raw = decodeRecord(project, "overworlds", overworldId).raw;
  const prefix = `furniture_${index}_`;
  if (raw?.[`${prefix}unknown_1`] !== HIDDEN_ITEM_EVENT_TYPE) throw new Error("This event isn't a hidden item.");
  const entry = readHiddenItemScript(project, Number(raw[`${prefix}script_id`]));
  if (!entry) throw new Error("This event doesn't use a recognized hidden item reward script.");
  if (sharedHiddenItemBytecode(entry)) throw new Error("This reward's bytecode is shared with another script ID.");
  return writeReward(project, entry, itemId, quantity);
}

export { loadHiddenItemTable, type HiddenItemTable } from "./hiddenItemDowsing";

function dowsingRow(project: ProjectState, table: HiddenItemTable, reward: HiddenItemReward) {
  const state = readDowsingTable(project, table);
  const slot = reward.scriptId - FIRST_SCRIPT;
  const at = state.offset + slot * HIDDEN_ITEM_ROW_BYTES;
  if (slot < 0 || slot >= state.count || dowsingFlag(state.bytes, at, table.flagBase) !== reward.flag) {
    throw new Error("This pickup's script and Dowsing flag differ.");
  }
  return { ...state, at };
}

function dowsingFlag(bytes: Uint8Array, at: number, flagBase: number): number {
  return (readU16(bytes, at) + flagBase) & 0xffff;
}

function stageDowsingRow(project: ProjectState, table: HiddenItemTable, row: ReturnType<typeof dowsingRow>, update: (bytes: Uint8Array, at: number) => void): void {
  const bytes = row.bytes.slice();
  update(bytes, row.at);
  stageDowsingTableBytes(project, table, row, bytes);
}

/** Script IDs present in any overworld, including alternate map layouts. */
function usedHiddenScripts(project: ProjectState): Set<number> {
  const used = new Set<number>();
  const count = project.narcs.overworlds?.fileCount ?? 0;
  for (let id = 0; id < count; id += 1) {
    const raw = decodeRecord(project, "overworlds", id).raw;
    if (!raw) throw new Error(`Overworld ${id} could not be decoded.`);
    for (const [key, value] of Object.entries(raw)) {
      if (value >= FIRST_SCRIPT && /^(?:(?:furniture|npc)_\d+_script_id|trigger_\d+_entity_id)$/u.test(key)) used.add(value);
    }
  }
  return used;
}

export function availableHiddenItemSlot(project: ProjectState): HiddenItemReward | undefined {
  const target = resolveScriptId(project, FIRST_SCRIPT, undefined);
  if (!target || !project.narcs.scripts?.rawFiles[target.fileId]) throw new Error("Load the Scripts archive to place hidden items.");
  const used = usedHiddenScripts(project);
  const available: HiddenItemReward[] = [];
  for (let scriptId = FIRST_SCRIPT; scriptId < FIRST_SCRIPT + MAX_HIDDEN_ITEM_COUNT; scriptId += 1) {
    if (!used.has(scriptId)) {
      const entry = readHiddenItemScript(project, scriptId);
      if (entry && !sharedHiddenItemBytecode(entry)) available.push(entry.reward);
    }
  }
  if (!available.length) return undefined;
  // Other scripts may call a pickup directly. Ignore possible matches rather than reusing those IDs.
  const candidates = new Set(available.map((entry) => entry.scriptId));
  for (const bytes of project.narcs.scripts!.rawFiles) {
    if (!bytes) continue;
    for (let at = 0; at + 4 <= bytes.length; at += 2) {
      if (readU16(bytes, at) === 0x1c) candidates.delete(readU16(bytes, at + 2));
    }
    if (!candidates.size) return undefined;
  }
  return available.find((entry) => candidates.has(entry.scriptId));
}

function worldPosition(scene: OverworldScene, x: number, y: number) {
  const worldX = x + scene.translateX;
  const worldY = y + scene.translateY;
  if (![worldX, worldY].every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffff)) {
    throw new Error("Choose a valid tile for the hidden item.");
  }
  return { worldX, worldY };
}

function writePosition(project: ProjectState, scene: OverworldScene, index: number, worldX: number, worldY: number): void {
  updateOverworldField(project, scene.overworldId, `furniture_${index}_x_cord`, worldX);
  updateOverworldField(project, scene.overworldId, `furniture_${index}_y_cord`, worldY);
}

export function canExpandHiddenItemTable(project: ProjectState, table: HiddenItemTable): boolean {
  return Boolean(table.sites && readDowsingTable(project, table).count < MAX_HIDDEN_ITEM_COUNT);
}

function allocateFoundFlag(project: ProjectState, table: HiddenItemTable, state: ReturnType<typeof readDowsingTable>): number {
  const used = usedEventFlags(project);
  for (let slot = 0; slot < state.count; slot += 1) {
    const flag = dowsingFlag(state.bytes, state.offset + slot * HIDDEN_ITEM_ROW_BYTES, table.flagBase);
    used.set(flag, "Hidden item");
  }
  const bw2 = project.session.baseRom === "BW2";
  // Use the rest of the native hidden-item flag range first, then unclaimed permanent flags.
  for (let flag = table.flagBase + stockHiddenItemCount(project); flag <= (bw2 ? 0xbf7 : 1099); flag += 1) {
    if (!used.has(flag)) return flag;
  }
  for (let flag = (bw2 ? 0x5f0 : 1420) - 1; flag >= 100; flag -= 1) {
    if (checkItemFlag(project, flag, used).ok) return flag;
  }
  throw new Error("There are no unclaimed permanent event flags for a new hidden item.");
}

function planNewHiddenItem(project: ProjectState, table: HiddenItemTable, scene: OverworldScene, worldX: number, worldY: number, itemId: number, quantity: number) {
  const state = readDowsingTable(project, table);
  const scriptId = FIRST_SCRIPT + state.count;
  if (usedHiddenScripts(project).has(scriptId)) throw new Error(`Hidden item script ${scriptId} is already assigned outside the native table.`);
  const { fileId } = resolveScriptId(project, scriptId, undefined)!;
  const scripts = project.narcs.scripts!;
  const flag = allocateFoundFlag(project, table, state);
  const bytes = appendHiddenItemScript(scripts.rawFiles[fileId], state.count, itemId, quantity, flag);
  const row = new Uint8Array(HIDDEN_ITEM_ROW_BYTES);
  // The native engine adds the flag base and narrows the result to a halfword.
  writeU16(row, 0, (flag - table.flagBase) & 0xffff);
  row[2] = 1;
  writeU16(row, 4, scene.header.index);
  writeU16(row, 6, worldX);
  writeU16(row, 8, worldY);
  const stageTable = planDowsingAppend(project, table, row);
  return { scriptId, stage: () => {
    scripts.rawFiles[fileId] = bytes;
    scripts.records.delete(fileId);
    markDirty(project, "scripts", fileId);
    stageTable();
  } };
}

export function placeHiddenItem(project: ProjectState, table: HiddenItemTable, scene: OverworldScene, options: { x: number; y: number; height: number; itemId: number; quantity: number }): number {
  const { x, y, height, itemId, quantity } = options;
  checkReward(itemId, quantity);
  if (!Number.isInteger(height) || height < -0x80000000 || height > 0x7fffffff) throw new Error("Enter a valid tile height.");
  const { worldX, worldY } = worldPosition(scene, x, y);
  const hasTile = scene.maps.some((map) => !map.empty && !map.missing && x >= map.x && y >= map.y && x < map.x + map.width && y < map.y + map.height);
  if (!hasTile) throw new Error("Choose a tile inside the map.");
  if (scene.furniture.some((entity) => !entity.isRail && entity.x === x && entity.y === y && entity.condition < 3)) {
    throw new Error("Choose a tile without another interaction.");
  }
  const raw = decodeRecord(project, "overworlds", scene.overworldId).raw;
  if (!raw || raw.furniture_count >= 255) throw new Error("This overworld's furniture table is full or unavailable.");
  const slot = availableHiddenItemSlot(project);
  let pickup: { scriptId: number; stage: () => void };
  if (slot) {
    const row = dowsingRow(project, table, slot);
    const entry = readHiddenItemScript(project, slot.scriptId)!;
    pickup = { scriptId: slot.scriptId, stage: () => {
      writeReward(project, entry, itemId, quantity);
      stageDowsingRow(project, table, row, (bytes, at) => {
        bytes[at + 2] = 1;
        bytes[at + 3] = 0;
        writeU16(bytes, at + 4, scene.header.index);
        writeU16(bytes, at + 6, worldX);
        writeU16(bytes, at + 8, worldY);
      });
    } };
  } else {
    if (!canExpandHiddenItemTable(project, table)) throw new Error("The hidden item table has reached its limit.");
    pickup = planNewHiddenItem(project, table, scene, worldX, worldY, itemId, quantity);
  }

  const index = addOverworldEntity(project, scene.overworldId, "furniture");
  updateOverworldField(project, scene.overworldId, `furniture_${index}_script_id`, pickup.scriptId);
  updateOverworldField(project, scene.overworldId, `furniture_${index}_unknown_1`, HIDDEN_ITEM_EVENT_TYPE);
  updateOverworldField(project, scene.overworldId, `furniture_${index}_z_cord`, height >>> 0);
  writePosition(project, scene, index, worldX, worldY);
  pickup.stage();
  return index;
}

function matchingDowsingRow(project: ProjectState, table: HiddenItemTable, scene: OverworldScene, entity: OverworldFurniture) {
  const reward = entity.isRail ? undefined : hiddenItemReward(project, entity.script);
  if (!reward) return undefined;
  const row = dowsingRow(project, table, reward);
  const zone = readU16(row.bytes, row.at + 4);
  const header = project.headers?.rows[zone + 1];
  const sameOverworld = zone === scene.header.index || Number(header?.overworlds_id ?? header?.map_id) === scene.overworldId;
  if (!sameOverworld) return undefined;
  // Some stock entries have a Dowsing point offset from the interaction tile.
  // Match the exact point only when this overworld reuses the same script twice.
  const sharesScript = scene.furniture.some((other) => other.index !== entity.index && other.script === entity.script && other.condition === HIDDEN_ITEM_EVENT_TYPE);
  if (sharesScript && (readU16(row.bytes, row.at + 6) !== entity.x + scene.translateX ||
      readU16(row.bytes, row.at + 8) !== entity.y + scene.translateY)) return undefined;
  return row;
}

export function moveHiddenItem(project: ProjectState, table: HiddenItemTable, scene: OverworldScene, entity: OverworldFurniture, x: number, y: number): void {
  if (entity.isRail) throw new Error("Rail pickups use rail coordinates.");
  const { worldX, worldY } = worldPosition(scene, x, y);
  const row = matchingDowsingRow(project, table, scene, entity);
  writePosition(project, scene, entity.index, worldX, worldY);
  if (row) stageDowsingRow(project, table, row, (bytes, at) => {
    writeU16(bytes, at + 6, worldX);
    writeU16(bytes, at + 8, worldY);
  });
}

export function removeHiddenItem(project: ProjectState, table: HiddenItemTable, scene: OverworldScene, entity: OverworldFurniture): void {
  const row = matchingDowsingRow(project, table, scene, entity);
  deleteOverworldEntity(project, scene.overworldId, "furniture", entity.index);
  if (row && row.bytes[row.at + 2] !== 0) stageDowsingRow(project, table, row, (bytes, at) => { bytes[at + 2] = 0; });
}
