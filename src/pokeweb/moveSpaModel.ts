import { validateShell } from "./shellLayers";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { invalidateMoveSpaArchiveCache } from "./moveAnimationPreviewModel";
import { loadActiveRomBytes } from "./persistence";
import { getGen5BattleSpaWorkspaceBytes, hasExperimentalSpaTags, parseSpaArchive, serializeSpaArchive, type SpaArchive } from "./nitroSpa";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { stageGuidedParticles } from "./guidedParticleRuntime";
import { isStockBattlefieldPulse, upgradeOriginPulseTiming } from "./originPulsePreset";
import { validateLayers } from "./particleComposer";
import { checkParticleArchiveAccess } from "./guidedParticles";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { createNarcStore, markDirty, type NarcStore, type ProjectState } from "./projectStore";

const MOVE_SPA_PATH = "a/0/0/6";

export async function ensureMoveSpaStore(project: ProjectState): Promise<NarcStore> {
  const loaded = project.narcs.move_spas;
  if (loaded) return loaded;

  const romBytes = project.originalRomBytes ?? (await loadActiveRomBytes());
  if (!romBytes) throw new Error("Original ROM bytes are unavailable. Reload the ROM before saving SPA edits.");
  const rom = new NintendoDSRom(romBytes, { fileData: "view" });
  const fileId = rom.fileId(MOVE_SPA_PATH);
  const store = createNarcStore("move_spas", MOVE_SPA_PATH, fileId, new NARC(rom.files[fileId]));
  project.narcs.move_spas = store;
  project.session.fileIds.move_spas = fileId;
  return store;
}

/** Also used by bundled effects inside their existing install transaction. */
export async function stageMoveSpaRuntime(project: ProjectState, shell: boolean, replacing = new Set<number>()) {
  if (!await stageGuidedParticles(project, shell)) return;
  const store = await ensureMoveSpaStore(project);
  for (const [id, raw] of store.rawFiles.entries()) {
    if (replacing.has(id) || !raw || (!hasExperimentalSpaTags(raw, true) && !isStockBattlefieldPulse(raw))) continue;
    const migrated = upgradeOriginPulseTiming(parseSpaArchive(raw));
    validateLayers(migrated);
    store.rawFiles[id] = serializeSpaArchive(migrated);
    store.records.delete(id);
    markDirty(project, "move_spas", id);
  }
}

export type SpaChange = { id: number; archive: SpaArchive; createOnly?: boolean };

export async function updateMoveSpaArchive(project: ProjectState, id: number, archive: SpaArchive, createOnly = false): Promise<Uint8Array> {
  return (await updateMoveSpaArchives(project,[{id,archive,createOnly}]))[0];
}

// Preflight the entire group. A five-bank composition and its runtime must be
// installed in one transaction, including conversion of existing guided banks.
export async function updateMoveSpaArchives(project: ProjectState, changes: SpaChange[]) {
  const ids = new Set(changes.map(c=>c.id));
  if (ids.size!==changes.length) throw new Error("Duplicate particle file.");
  const prepared = changes.map(({id,archive,createOnly})=>{
    if (!Number.isInteger(id) || id<0 || id>65535) throw new Error("Invalid SPA ID.");
    checkParticleArchiveAccess(archive);
    validateLayers(archive);
    validateShell(archive);
    const bytes=serializeSpaArchive(upgradeOriginPulseTiming(archive));
    const reparsed=parseSpaArchive(bytes);
    const guided=reparsed.resources.some(r=>r.orbit || r.tide || r.shell);
    if (guided && getGen5BattleSpaWorkspaceBytes(bytes)>0x4800) throw new Error("This SPA exceeds BW2's battle particle memory limit.");
    return {id,archive,createOnly,bytes,reparsed,guided};
  });
  const write=async (target: ProjectState) => {
    const store=await ensureMoveSpaStore(target);
    if (prepared.some(c=>c.createOnly && c.id<store.rawFiles.length)) throw new Error("This SPA slot is now in use. Revert and reopen the preset.");
    const put=(id:number,bytes:Uint8Array)=>{
      ensureMoveSpaSlot(store,id);
      store.rawFiles[id]=bytes;
      store.records.delete(id);
      markDirty(target,"move_spas",id);
    };
    for (const {id,bytes} of prepared) put(id,bytes);
  };
  if (prepared.some(c=>c.guided)) {
    const shell=prepared.some(c=>c.reparsed.resources.some(r=>r.shell));
    await installCodeInjectionPatch(project, async staged => {
      await stageMoveSpaRuntime(staged, shell, ids);
      await write(staged);
    });
  } else await write(project);
  for (const {archive,reparsed} of prepared) Object.assign(archive,reparsed);
  invalidateMoveSpaArchiveCache(project);
  return prepared.map(c=>c.bytes);
}

export async function copyMoveSpaArchive(project: ProjectState, targetSpaId: number, sourceSpaId: number): Promise<Uint8Array> {
  const store = await ensureMoveSpaStore(project);
  if (!Number.isInteger(sourceSpaId) || sourceSpaId < 0 || sourceSpaId >= store.rawFiles.length) {
    throw new Error(`Move SPA ${sourceSpaId} does not exist in move_spas`);
  }
  const source = store.rawFiles[sourceSpaId];
  if (!source) throw new Error(`Move SPA ${sourceSpaId} does not exist in move_spas`);
  if (hasExperimentalSpaTags(source)) requireAnimationAccess();
  ensureMoveSpaSlot(store, targetSpaId);
  const bytes = source.slice();
  store.rawFiles[targetSpaId] = bytes;
  store.records.delete(targetSpaId);
  markDirty(project, "move_spas", targetSpaId);
  invalidateMoveSpaArchiveCache(project, targetSpaId);
  recordGenericChange(project, "move_spas", `Move SPA ${targetSpaId} copied from SPA ${sourceSpaId}.`, `SPA ${targetSpaId}`, {
    key: `move-spa-copy:${targetSpaId}`,
  });
  return bytes;
}

function ensureMoveSpaSlot(store: NarcStore, spaId: number): void {
  if (!Number.isInteger(spaId) || spaId < 0) throw new Error("Move SPA ID must be a non-negative integer");
  while (store.rawFiles.length <= spaId) store.rawFiles.push(new Uint8Array());
  store.fileCount = store.rawFiles.length;
}

export async function exportMoveSpaArchive(project: ProjectState, spaId: number, archiveOverride?: SpaArchive): Promise<Uint8Array> {
  if (archiveOverride) {
    checkParticleArchiveAccess(archiveOverride);
    return serializeSpaArchive(archiveOverride);
  }
  const store = await ensureMoveSpaStore(project);
  const bytes = store.rawFiles[spaId];
  if (!bytes) throw new Error(`Move SPA ${spaId} does not exist in move_spas`);
  if (hasExperimentalSpaTags(bytes)) requireAnimationAccess();
  return bytes.slice();
}
