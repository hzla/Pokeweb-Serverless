import { readU16, writeU16 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import type { ProjectState } from "./projectStore";
import { getRomFileBytes } from "./fileSystemModel";
import { verifyPwtHooks } from "./pwtSixPokemonRuntime";

export const DRIFTVEIL_OVERLAY = 55;
export const PWT_BATTLE_OVERLAY = 134;
const PLAYER_BRANCH = 0x186e;
const SKIP_PLAYER = 0xd005;
const APPLY_RULE = 0x46c0; // Thumb nop
export const SET_LEVEL_RULE = 4;

// Battle setup normally skips the player's regulation call for cup 11.
// The opponent call and story-specific cutscenes are independent.
function playerBranch(data: Uint8Array | undefined, game: string): number | undefined {
  const signature = [0x1c28, 0xf7f5, 0xfbdc, 0x280b, SKIP_PLAYER, 0x1c28, 0xf7f5, 0xfd41,
    0x6a61, 0xf62f, game === "IREO" ? 0xf8a0 : 0xf896, 0x6ce0];
  const start = PLAYER_BRANCH - 8;
  if (!data || !signature.every((word, i) => {
    const at = start + i * 2;
    const value = readU16(data, at);
    return value === word || (at === PLAYER_BRANCH && value === APPLY_RULE);
  })) return undefined;
  return readU16(data, PLAYER_BRANCH);
}

export function firstVisitPlayerScaling(project: ProjectState): boolean | undefined {
  if (!supportsDriftveilLevelEditing(project)) return undefined;
  const branch = playerBranch(project.overlays[PWT_BATTLE_OVERLAY], project.romInfo.idCode);
  if (branch === undefined) return undefined;
  return project.patches?.pwtDriftveilLevels?.scalePlayer ?? (branch === APPLY_RULE);
}

const SIGNATURE_OFFSET = 0x808;
// WbtSystem_GetRegulation, after loading the regulation. The US B2/W2
// functions have identical instructions at this overlay-relative offset.
const STOCK = [0x68e8, 0x280b, 0xd001, 0x2804, 0xd103, 0x1c28, 0x2119, 0x30d2, 0x7001];
const BRANCHES = { firstVisit: { word: 2, bypass: 0xd005 }, repeatable: { word: 4, bypass: 0xe003 } } as const;
export type DriftveilCup = keyof typeof BRANCHES;

export function driftveilCupForRegulation(id: number): DriftveilCup | undefined {
  if (id === 37) return "firstVisit";
  if (id >= 29 && id <= 32) return "repeatable";
  return undefined;
}

export function supportsDriftveilLevelEditing(project: ProjectState) {
  return project.session.baseRom === "BW2" &&
    ["IREO", "IRDO"].includes(project.romInfo.idCode) &&
    (project.originalRomBytes?.[30] ?? 0) === 0;
}

function recognized(bytes: Uint8Array) {
  if (bytes.length < SIGNATURE_OFFSET + STOCK.length * 2) return false;
  return STOCK.every((word, index) => {
    const actual = readU16(bytes, SIGNATURE_OFFSET + index * 2);
    return actual === word || Object.values(BRANCHES).some(branch => branch.word === index && actual === branch.bypass);
  });
}

export function readsDriftveilRegulation(project: ProjectState, cup: DriftveilCup) {
  if (project.patches?.pwtDriftveilLevels?.[cup]) return true;
  const bytes = project.overlays[DRIFTVEIL_OVERLAY];
  const branch = BRANCHES[cup];
  return Boolean(bytes && recognized(bytes) && readU16(bytes, SIGNATURE_OFFSET + branch.word * 2) === branch.bypass);
}

export function requestDriftveilRegulationLevel(project: ProjectState, cup: DriftveilCup) {
  if (!supportsDriftveilLevelEditing(project)) return;
  const patches = project.patches ??= { dirtyOverlayIds: [] };
  (patches.pwtDriftveilLevels ??= {})[cup] = true;
}

function loadOverlay(project: ProjectState, rom: NintendoDSRom, id = DRIFTVEIL_OVERLAY) {
  return loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_, fileId) => getRomFileBytes(project, rom, fileId), new Set([id])).get(id);
}

/** Read the current overlay for display when opening World Tournament. */
export function loadDriftveilLevelOverlay(project: ProjectState, rom: NintendoDSRom) {
  if (!supportsDriftveilLevelEditing(project)) return;
  for (const id of [DRIFTVEIL_OVERLAY, PWT_BATTLE_OVERLAY]) {
    if (project.overlays[id]?.length) continue;
    const overlay = loadOverlay(project, rom, id);
    if (overlay) project.overlays[id] = overlay.data;
  }
}

/** Apply the level and player branch edits independently at export. Also catches dirty
 * regulation records imported or migrated without using the field editor. */
export function materializeDriftveilLevels(project: ProjectState, rom: NintendoDSRom) {
  if (!supportsDriftveilLevelEditing(project) || rom.data[30] !== 0) return;
  const requested = { ...project.patches?.pwtDriftveilLevels };
  const store = project.narcs.regulations;
  if (store?.dirty.size) {
    const original = new NARC(rom.files[store.fileId]);
    for (const id of store.dirty) {
      const cup = driftveilCupForRegulation(id);
      const level = store.rawFiles[id]?.[4];
      if (cup && level !== undefined && level !== original.files[id]?.[4] && (cup !== "firstVisit" || level !== 25)) requested[cup] = true;
    }
  }
  const battle = preparePlayerScaling(project, rom, requested.scalePlayer);
  materializeRegulationLevels(project, rom, requested);
  if (battle) {
    project.overlays[PWT_BATTLE_OVERLAY] = battle;
    const patches = project.patches ??= { dirtyOverlayIds: [] };
    if (!patches.dirtyOverlayIds.includes(PWT_BATTLE_OVERLAY)) patches.dirtyOverlayIds.push(PWT_BATTLE_OVERLAY);
  }
}

function preparePlayerScaling(project: ProjectState, rom: NintendoDSRom, requested: boolean | undefined) {
  const store = project.narcs.regulations;
  if (requested === undefined && !store?.dirty.has(37)) return;
  const battle = loadOverlay(project, rom, PWT_BATTLE_OVERLAY);
  const bytes = project.overlays[PWT_BATTLE_OVERLAY] ?? battle?.data;
  const current = playerBranch(bytes, rom.idCode);
  if (requested === undefined && current !== APPLY_RULE) return;
  if (!battle || !bytes || current === undefined) throw Error("Cannot change player levels. Unrecognized PWT battle code in overlay 134.");
  const enabled = requested ?? (current === APPLY_RULE);
  const rule = store?.rawFiles[37];
  if (enabled && rule && (rule[5] !== SET_LEVEL_RULE || !rule[4] || rule[4] > 100)) {
    throw Error("Use Set Level with a level from 1 to 100 in regulation #37, or turn off Match player levels in Driftveil (first visit).");
  }
  const branch = enabled ? APPLY_RULE : SKIP_PLAYER;
  if (current !== branch || enabled) {
    verifyPwtHooks(project, rom, [{
      module: PWT_BATTLE_OVERLAY, address: battle.ramAddress + PLAYER_BRANCH - 8,
      bytes: bytes.slice(PLAYER_BRANCH - 8, PLAYER_BRANCH + 16),
    }], "Driftveil player levels", new Uint8Array());
  }
  if (current === branch) return;
  const next = bytes.slice();
  writeU16(next, PLAYER_BRANCH, branch);
  return next;
}

function materializeRegulationLevels(project: ProjectState, rom: NintendoDSRom, requested: Partial<Record<DriftveilCup, boolean>>) {
  if (!requested.firstVisit && !requested.repeatable) return;
  const overlay = loadOverlay(project, rom);
  const data = project.overlays[DRIFTVEIL_OVERLAY] ?? overlay?.data;
  if (!overlay || !data || !recognized(data)) throw Error("Cannot change Driftveil levels: overlay 55 has unrecognized regulation code.");
  const changes = (Object.keys(BRANCHES) as DriftveilCup[]).filter(cup => requested[cup] &&
    readU16(data, SIGNATURE_OFFSET + BRANCHES[cup].word * 2) !== BRANCHES[cup].bypass);
  if (!changes.length) return;
  // Check each changed branch for collisions with existing injected code. The
  // Six-Pokémon PWT hook begins at the return site after the signature.
  verifyPwtHooks(project, rom, changes.map(cup => {
    const offset = SIGNATURE_OFFSET + BRANCHES[cup].word * 2;
    return { module: DRIFTVEIL_OVERLAY, address: overlay.ramAddress + offset, bytes: data.slice(offset, offset + 2) };
  }), "Driftveil regulation levels", new Uint8Array());
  const next = data.slice();
  for (const cup of changes) writeU16(next, SIGNATURE_OFFSET + BRANCHES[cup].word * 2, BRANCHES[cup].bypass);
  project.overlays[DRIFTVEIL_OVERLAY] = next;
  const patches = project.patches ??= { dirtyOverlayIds: [] };
  if (!patches.dirtyOverlayIds.includes(DRIFTVEIL_OVERLAY)) patches.dirtyOverlayIds.push(DRIFTVEIL_OVERLAY);
}
