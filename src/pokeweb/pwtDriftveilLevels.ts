import { readU16, writeU16 } from "../nds/binary";
import { loadOverlayTable } from "../nds/code";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import type { ProjectState } from "./projectStore";
import { getRomFileBytes } from "./fileSystemModel";
import { verifyPwtHooks } from "./pwtSixPokemonRuntime";

export const DRIFTVEIL_OVERLAY = 55;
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

function loadOverlay(project: ProjectState, rom: NintendoDSRom) {
  return loadOverlayTable(project.patches?.arm9OverlayTable ?? rom.arm9OverlayTable,
    (_, fileId) => getRomFileBytes(project, rom, fileId), new Set([DRIFTVEIL_OVERLAY])).get(DRIFTVEIL_OVERLAY);
}

/** Read the current overlay for display when opening World Tournament. */
export function loadDriftveilLevelOverlay(project: ProjectState, rom: NintendoDSRom) {
  if (!supportsDriftveilLevelEditing(project) || project.overlays[DRIFTVEIL_OVERLAY]?.length) return;
  const overlay = loadOverlay(project, rom);
  if (overlay) project.overlays[DRIFTVEIL_OVERLAY] = overlay.data;
}

/** Apply the two branch edits independently at export. Also catches dirty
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
