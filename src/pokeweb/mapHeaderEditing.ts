import { readU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { withProjectMutationLock } from "./codeInjectionInstall";
import { getRomFileBytes } from "./fileSystemModel";
import { addMapHeader, removeLastAddedMapHeader } from "./headerModel";
import { MAP_HEADER_SIZE, stockMapHeaderCount } from "./mapHeaderLayout";
import { planMapHeaderRuntime } from "./mapHeaderRuntime";
import { parseGen5MatrixFile } from "./gen5MatrixModel";
import { gen5ResolvedScriptOperands } from "./gen5ScriptCommands";
import { bw2ScriptOverlayLookup } from "./bw2ScriptOverlayContext";
import { groupByteLength } from "./overworldModel";
import { readFieldCameraBindings, readFieldCameraLayout } from "./fieldCameraLookup";
import { OVERWORLD_WEATHER_CALENDAR_PATH, parseOverworldWeatherCalendar } from "./overworldWeatherModel";
import { getPhenomenaConfig, isPhenomenaRuntimeStaged } from "./phenomenaModel";
import { activeRomMatchesProject, loadActiveRomBytes } from "./persistence";
import type { ProjectState } from "./projectStore";

async function loadHeaderSource(project: ProjectState): Promise<NintendoDSRom> {
  let bytes = project.originalRomBytes;
  if (!bytes && await activeRomMatchesProject(project)) bytes = await loadActiveRomBytes();
  if (!bytes) throw new Error("Reconnect the source ROM to change the map header table.");
  return new NintendoDSRom(bytes, { fileData: "view" });
}

export function createMapHeader(project: ProjectState, sourceRowId: number): Promise<number> {
  return withProjectMutationLock(project, async () => {
    const rom = await loadHeaderSource(project);
    const count = (project.narcs.headers?.rawFiles[0]?.length ?? 0) / MAP_HEADER_SIZE;
    const nextCount = count === stockMapHeaderCount(rom.idCode) ? count + 2 : count + 1;
    planMapHeaderRuntime(project, rom, nextCount);
    return addMapHeader(project, sourceRowId);
  });
}

export function canDeleteMapHeader(project: ProjectState, rowId: number): boolean {
  return project.firstAddedHeaderId !== undefined && rowId - 1 >= project.firstAddedHeaderId &&
    rowId === project.headers?.count && Boolean(project.headers.rows[rowId]);
}

export function deleteMapHeader(project: ProjectState, rowId: number): Promise<void> {
  return withProjectMutationLock(project, async () => {
    if (!canDeleteMapHeader(project, rowId)) throw new Error("Only the newest header added in this project can be deleted.");
    const rom = await loadHeaderSource(project);
    const blocker = mapHeaderDeletionBlocker(project, rom, rowId - 1);
    if (blocker) throw new Error(blocker);
    removeLastAddedMapHeader(project, rowId);
  });
}

/** Read structured references even when their editors have not loaded the archives. */
export function mapHeaderDeletionBlocker(project: ProjectState, rom: NintendoDSRom, zone: number): string | undefined {
  const bw2 = project.session.baseRom === "BW2";
  const members = (name: "matrix" | "overworlds" | "town_map" | "scripts", path: string): Uint8Array[] => {
    const loaded = project.narcs[name];
    if (loaded) return loaded.rawFiles;
    const added = project.fileSystem?.additions?.[path];
    return new NARC(added ?? getRomFileBytes(project, rom, rom.fileId(path)), { fileData: "view" }).files;
  };
  const parent = Object.values(project.headers?.rows ?? {}).find(row => row.index !== zone && row.parent_map_id === zone);
  if (parent) return `Header ${parent.index} uses this header as its Town Map zone group.`;

  for (const [id, bytes] of members("matrix", "a/0/0/9").entries()) {
    if (!bytes.length) continue;
    const matrix = project.narcs.matrix?.records.get(id)?.raw ?? parseGen5MatrixFile(bytes);
    if (!matrix.matrix_flags) continue;
    for (let cell = 0; cell < matrix.width * matrix.height; cell++) {
      if (matrix[`header_${cell}`] === zone) return `Matrix ${id} has a cell assigned to this header.`;
    }
  }

  for (const [id, bytes] of members("overworlds", bw2 ? "a/1/2/6" : "a/1/2/5").entries()) {
    const edited = project.narcs.overworlds?.dirty.has(id) && project.narcs.overworlds.records.get(id)?.raw;
    if (edited) {
      for (let i = 0; i < edited.warp_count; i++) {
        if (edited[`warp_${i}_map_id`] === zone) return `Overworld ${id} has a warp to this header.`;
      }
      continue;
    }
    if (bytes.length < 8) continue;
    const first = 8 + bytes[4] * groupByteLength("furniture") + bytes[5] * groupByteLength("npc");
    const stride = groupByteLength("warp");
    const end = first + bytes[6] * stride;
    if (end > bytes.length) throw new Error(`Cannot check the warps in overworld ${id}.`);
    for (let offset = first; offset < end; offset += stride) {
      if (readU16(bytes, offset) === zone) return `Overworld ${id} has a warp to this header.`;
    }
  }

  const places = members("town_map", bw2 ? "a/0/8/5" : "a/0/8/6")[0];
  if (!places || places.length % 54) throw new Error("Cannot check the Town Map area table.");
  for (let offset = 0; offset < places.length; offset += 54) {
    if (readU16(places, offset) === zone) return "The Town Map has an area assigned to this header.";
  }
  if (project.flyDestinations?.overrides[zone]) return "Fly has a landing override for this header.";
  const projectWithSource = project.originalRomBytes === rom.data ? project : { ...project, originalRomBytes: rom.data };
  if (isPhenomenaRuntimeStaged(projectWithSource) && getPhenomenaConfig(projectWithSource).groups.some(group => group.zones.includes(zone))) {
    return "An encounter phenomenon group uses this header.";
  }
  if (bw2) {
    const calendarId = rom.filenames.idOf(OVERWORLD_WEATHER_CALENDAR_PATH);
    if (calendarId !== undefined && parseOverworldWeatherCalendar(getRomFileBytes(project, rom, calendarId)).zones.has(zone)) {
      return "A calendar weather schedule uses this header.";
    }
  }
  if (rom.idCode === "IRDO") {
    let hasCameraTable = false;
    try { readFieldCameraLayout(project.arm9, rom.arm9RamAddress); hasCameraTable = true; }
    catch { /* This ROM does not use an editable camera binding table. */ }
    const cameraId = rom.filenames.idOf("a/1/5/6");
    if (hasCameraTable && cameraId !== undefined) {
      const archive = new NARC(getRomFileBytes(project, rom, cameraId), { fileData: "view" });
      if (readFieldCameraBindings(project.arm9, rom.arm9RamAddress, archive.files).some(binding => binding.zoneId === zone)) {
        return "A camera region assignment uses this header.";
      }
    }
  }
  if (Object.values(project.fieldScenes?.scenes ?? {}).some(scene => scene.zoneId === zone)) return "A field scene uses this header.";
  if (Object.values(project.cutsceneAuthoring?.scenes ?? {}).some(({ source }) => source.stage.kind === "map" && source.stage.zoneId === zone)) {
    return "A cutscene uses this header.";
  }

  // Check zone operands in edited scripts using the native command layout.
  const zoneOperands: Record<number, number[]> = {
    0x59: [3], 0xbe: [2], 0xbf: [2], 0xc0: [2], 0xc1: [2], 0xc2: [2], 0xdc: [2], 0x247: [2],
  };
  if (bw2) Object.assign(zoneOperands, { 0x28a: [2], 0x2cf: [2] });
  const scriptPath = bw2 ? "a/0/5/6" : "a/0/5/7";
  const scriptsStore = project.narcs.scripts;
  const scriptFileId = rom.filenames.idOf(scriptPath);
  const checkAllScripts = Boolean(project.fileSystem?.additions?.[scriptPath] ||
    (scriptFileId !== undefined && project.fileSystem?.replacements?.[scriptFileId]));
  if (checkAllScripts || scriptsStore?.dirty.size) {
    const scripts = members("scripts", scriptPath);
    const overlayLookup = bw2 ? bw2ScriptOverlayLookup(rom) : undefined;
    for (const [id, bytes] of scripts.entries()) {
      if (!checkAllScripts && !scriptsStore?.dirty.has(id)) continue;
      const targets = gen5ResolvedScriptOperands(bytes, project.session.baseRom, zoneOperands, { overlayId: overlayLookup?.(id).overlayId });
      if (targets.some(target => target.values.includes(zone))) return `Script ${id} references this header.`;
    }
  }
}
