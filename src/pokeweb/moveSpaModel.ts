import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { recordGenericChange } from "./actionChangelog";
import { invalidateMoveSpaArchiveCache } from "./moveAnimationPreviewModel";
import { loadActiveRomBytes } from "./persistence";
import { getGen5BattleSpaWorkspaceBytes, hasExperimentalSpaTags, parseSpaArchive, serializeSpaArchive, type SpaArchive } from "./nitroSpa";
import { installCodeInjectionPatch } from "./codeInjectionInstall";
import { stageGuidedParticles } from "./guidedParticleRuntime";
import { upgradeOriginPulseTiming } from "./originPulsePreset";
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

export async function updateMoveSpaArchive(project: ProjectState, spaId: number, archive: SpaArchive, createOnly = false): Promise<Uint8Array> {
  checkParticleArchiveAccess(archive);
  const bytes = serializeSpaArchive(upgradeOriginPulseTiming(archive));
  const reparsed = parseSpaArchive(bytes);
  const write = async (target: ProjectState) => {
    const store = await ensureMoveSpaStore(target);
    if (createOnly && spaId < store.rawFiles.length) throw new Error("This SPA slot is now in use. Revert and reopen the preset.");
    ensureMoveSpaSlot(store, spaId);
    store.rawFiles[spaId] = bytes;
    store.records.delete(spaId);
    markDirty(target, "move_spas", spaId);
  };
  if (reparsed.resources.some(r => r.orbit || r.tide)) {
    if (getGen5BattleSpaWorkspaceBytes(bytes) > 18432) throw new Error("This SPA exceeds BW2's battle particle memory limit.");
    await installCodeInjectionPatch(project, async staged => {
      await stageGuidedParticles(staged);
      await write(staged);
    });
  } else await write(project);
  archive.rawHeader = reparsed.rawHeader;
  archive.resourceCount = reparsed.resourceCount;
  archive.textureCount = reparsed.textureCount;
  archive.resources = reparsed.resources;
  archive.textures = reparsed.textures;
  archive.warnings = reparsed.warnings;
  invalidateMoveSpaArchiveCache(project, spaId);
  return bytes;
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
