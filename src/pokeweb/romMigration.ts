import { equalBytes, readAscii, readU32 } from "../nds/binary";
import { decompressCode } from "../nds/codeCompression";
import { saveFnt } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { HISTORY_PATH } from "../nds/romHistoryFile";
import { VERSION_BY_ID_CODE_PREFIX, type BaseVersion } from "./constants";
import { addRomFile, isNarcBytes, listNamedFiles, replaceRomFile } from "./fileSystemModel";
import { detectPmcInstallFromRom } from "./pmcModel";
import { readComparisonProject } from "./loader";
import { refreshProjectSessionIndexes } from "./projectSession";
import { applyMigrationPatches, inspectMigrationPatches, type MigrationPatch } from "./romMigrationPatches";
import { ADDED_TRAINERS_PATH } from "./trainerAppendMetadata";

type MigrationRom = { bytes: Uint8Array; name: string };
export type MigrationInputs = { edited: MigrationRom; baseline: MigrationRom; target: MigrationRom };
export type MigrationRow = {
  path: string;
  status: "ready" | "current" | "review";
  detail: string;
};
export type MigrationPlan = {
  target: MigrationRom;
  sourceVersion: BaseVersion;
  targetVersion: BaseVersion;
  files: Map<string, Uint8Array>;
  additions: Map<string, Uint8Array>;
  patches: MigrationPatch[];
  rows: MigrationRow[];
};

function equal(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && equalBytes(a, b));
}

function filesByPath(rom: NintendoDSRom): Map<string, Uint8Array> {
  const overlays = new Set([...overlayMap(rom, "arm9").values(), ...overlayMap(rom, "arm7").values()].map((entry) => entry.fileId));
  return new Map(listNamedFiles(rom.filenames).filter(({ id }) => !overlays.has(id)).map(({ path, id }) => [path, rom.files[id]]));
}

function narc(bytes: Uint8Array): NARC | undefined {
  if (readAscii(bytes, 0, 4) !== "NARC") return;
  try { return new NARC(bytes, { fileData: "view" }); } catch { return undefined; }
}

type ArchiveMerge = { bytes?: Uint8Array; changed: number; current: number; conflicts: number[] };

/** Member IDs are part of the callers' ABI, so layouts get compared before merging. */
export function mergeMigrationArchive(base: Uint8Array, edited: Uint8Array, target: Uint8Array): ArchiveMerge | undefined {
  const before = narc(base), after = narc(edited), destination = narc(target);
  if (!before || !after || !destination || before.files.length !== after.files.length || before.files.length !== destination.files.length) return;
  const names = saveFnt(before.filenames);
  if (!equal(names, saveFnt(after.filenames)) || !equal(names, saveFnt(destination.filenames))) return;
  const result: ArchiveMerge = { changed: 0, current: 0, conflicts: [] };
  for (const [index, entry] of after.files.entries()) {
    if (equal(entry, before.files[index])) continue;
    if (equal(entry, destination.files[index])) result.current++;
    else if (equal(before.files[index], destination.files[index])) {
      destination.files[index] = entry;
      result.changed++;
    } else {
      result.conflicts.push(index);
    }
  }
  if (result.changed && !result.conflicts.length) result.bytes = destination.save();
  return result;
}

function checkedRom(input: MigrationRom, role: string): NintendoDSRom {
  const rom = new NintendoDSRom(input.bytes, { fileData: "view" });
  if (VERSION_BY_ID_CODE_PREFIX[rom.idCode.slice(0, 3)]?.generation !== "gen5")
    throw new Error(`Choose a Black, White, Black 2 or White 2 ROM for ${role}.`);
  return rom;
}

function overlayMap(rom: NintendoDSRom, cpu: "arm9" | "arm7"): Map<number, { table: Uint8Array; file?: Uint8Array; fileId: number }> {
  const table = cpu === "arm9" ? rom.arm9OverlayTable : rom.arm7OverlayTable;
  const byId = new Map<number, { table: Uint8Array; file?: Uint8Array; fileId: number }>();
  for (let offset = 0; offset + 32 <= table.length; offset += 32) {
    const id = readU32(table, offset), fileId = readU32(table, offset + 24);
    byId.set(id, { table: table.subarray(offset + 4, offset + 24), file: rom.files[fileId], fileId });
  }
  return byId;
}

function programEqual(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (equal(a, b)) return true;
  if (!a || !b) return false;
  try { return equal(decompressCode(a), decompressCode(b)); } catch { return false; }
}

function appendExecutableDifferences(edited: NintendoDSRom, baseline: NintendoDSRom, rows: MigrationRow[]): Set<number> {
  const review = (path: string, detail: string) => rows.push({ path, status: "review", detail });
  if (!programEqual(edited.arm9, baseline.arm9)) review("ARM9", "Native code differs. Supported patches are listed separately.");
  if (!programEqual(edited.arm7, baseline.arm7)) review("ARM7", "Native program changes require a manual port.");
  if (!equal(edited.banner, baseline.banner)) review("ROM banner", "The destination keeps its own banner.");
  for (const [label, offsetField, sizeField] of [["ARM9i", 0x1c0, 0x1cc], ["ARM7i", 0x1d0, 0x1dc]] as const) {
    const program = (rom: NintendoDSRom) => {
      const at = readU32(rom.data, offsetField), size = readU32(rom.data, sizeField);
      return rom.data.subarray(at, at + size);
    };
    if (!equal(program(edited), program(baseline))) review(label, "DSi program changes require a manual port.");
  }
  const editedOverlayFileIds = new Set<number>();
  for (const cpu of ["arm9", "arm7"] as const) {
    const before = overlayMap(baseline, cpu), after = overlayMap(edited, cpu);
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id), next = after.get(id);
      if (next) editedOverlayFileIds.add(next.fileId);
      if (!equal(old?.table, next?.table) || !programEqual(old?.file, next?.file)) {
        review(`${cpu.toUpperCase()} overlay ${id}`, "Native overlay differs. Supported patches are listed separately.");
      }
    }
  }
  return editedOverlayFileIds;
}

export function planRomMigration(inputs: MigrationInputs): MigrationPlan {
  const edited = checkedRom(inputs.edited, "the edited source");
  const baseline = checkedRom(inputs.baseline, "the vanilla source");
  const target = checkedRom(inputs.target, "the destination");
  const source = VERSION_BY_ID_CODE_PREFIX[baseline.idCode.slice(0, 3)];
  const destination = VERSION_BY_ID_CODE_PREFIX[target.idCode.slice(0, 3)];
  if (edited.idCode !== baseline.idCode || edited.data[0x1e] !== baseline.data[0x1e]) {
    throw new Error("The vanilla ROM must be the same game, region, and revision as the edited source.");
  }
  if (source.baseRom !== destination.baseRom || baseline.idCode[3] !== target.idCode[3]) {
    throw new Error("Choose a target in the same game pair and region: Black / White or Black 2 / White 2.");
  }
  const originalPmc = detectPmcInstallFromRom(baseline);
  if (originalPmc || baseline.filenames.idOf(HISTORY_PATH) !== undefined) throw new Error("The vanilla source contains installed patches or Pokeweb history.");

  const files = new Map<string, Uint8Array>();
  const additions = new Map<string, Uint8Array>();
  const rows: MigrationRow[] = [];
  const editedFiles = filesByPath(edited), baselineFiles = filesByPath(baseline), targetFiles = filesByPath(target);
  const sourceProject = readComparisonProject(edited, new Set()).project;
  sourceProject.codeInjection = detectPmcInstallFromRom(edited);
  const patches = inspectMigrationPatches(sourceProject, rows);
  const patchPaths = new Set(patches.flatMap((patch) => patch.paths));
  const overlayIds = appendExecutableDifferences(edited, baseline, rows);
  const knownFileIds = new Set(listNamedFiles(edited.filenames).map(({ id }) => id));
  if (edited.files.some((bytes, id) => bytes.length > 0 && !knownFileIds.has(id) && !overlayIds.has(id) && !equal(bytes, baseline.files[id]))) {
    rows.push({ path: "Unnamed ROM files", status: "review", detail: "Changed files without a stable path need manual mapping." });
  }
  const blockedArchives = new Set<string>();
  for (const path of new Set([...baselineFiles.keys(), ...editedFiles.keys()])) {
    const before = baselineFiles.get(path), after = editedFiles.get(path), into = targetFiles.get(path);
    if (equal(before, after) || path === HISTORY_PATH || patchPaths.has(path.toLowerCase())) continue;
    if (/^(codeinjection\/|(?:patches|lib)\/.*\.(?:dll|rpm)$)/iu.test(path)) {
      rows.push({ path, status: "review", detail: "Module or loader data needs a matching destination installer." });
    } else if (equal(after, into)) {
      rows.push({ path, status: "current", detail: "The destination already has this change." });
    } else if (path === ADDED_TRAINERS_PATH && !before && !into && after) {
      additions.set(path, after.slice());
      rows.push({ path, status: "ready", detail: "Keep the added trainers editable in Pokeweb." });
    } else if (before && after && isNarcBytes(before) && !narc(after)) {
      blockedArchives.add(path);
      rows.push({ path, status: "review", detail: "The edited archive could not be read as a NARC." });
    } else if (before && after && into && equal(before, into)) {
      files.set(path, after.slice());
      rows.push({ path, status: "ready", detail: "The destination matches the original file." });
    } else {
      const merge = before && after && into ? mergeMigrationArchive(before, after, into) : undefined;
      if (merge?.bytes) {
        files.set(path, merge.bytes);
        rows.push({ path, status: "ready", detail: `${merge.changed} archive members can transfer.` });
      } else if (merge && !merge.conflicts.length) {
        if (merge.current) rows.push({ path, status: "current", detail: "The destination already has the edited members." });
      } else {
        blockedArchives.add(path);
        const detail = merge?.conflicts.length ? `The destination differs at edited member(s) ${merge.conflicts.slice(0, 8).join(", ")}${merge.conflicts.length > 8 ? "…" : ""}.`
          : !before ? "New file needs its references checked." : !after ? "File removal needs its references checked."
          : "The destination file has different data or layout.";
        rows.push({ path, status: "review", detail });
      }
    }
  }
  const trainerPair = source.baseRom === "BW2" ? ["a/0/9/1", "a/0/9/2"] : ["a/0/9/2", "a/0/9/3"];
  const dialogue = source.baseRom === "BW2" ? ["a/0/8/9", "a/0/9/0", "a/0/0/2"] : ["a/0/9/0", "a/0/9/1", "a/0/0/2"];
  const blockGroup = (paths: string[], detail: string) => {
    if (!paths.some((path) => blockedArchives.has(path))) return;
    for (const row of rows) {
      if (!paths.includes(row.path) || !(files.delete(row.path) || additions.delete(row.path))) continue;
      row.status = "review";
      row.detail = detail;
      blockedArchives.add(row.path);
    }
  };
  if (rows.some((row) => row.path === ADDED_TRAINERS_PATH)) {
    blockGroup([...trainerPair, ...dialogue, ADDED_TRAINERS_PATH], "Added trainers and their text need to transfer together.");
  } else {
    blockGroup(trainerPair, "The paired trainer archive needs review.");
    blockGroup(dialogue, "Dialogue text and its lookup tables need to transfer together.");
  }
  const trainerDataBlocked = [...trainerPair, ADDED_TRAINERS_PATH].some((path) => blockedArchives.has(path));
  const compatiblePatches = patches.filter((patch) => {
    if (!trainerDataBlocked || ![...patch.files.keys()].some((path) => path.startsWith("battle/trainer-"))) return true;
    const row = rows.find((candidate) => candidate.path === patch.name)!;
    row.status = "review";
    row.detail = "This patch's trainer settings need the matching trainer data.";
    return false;
  });
  return { target: inputs.target, sourceVersion: source.baseVersion, targetVersion: destination.baseVersion, files, additions, patches: compatiblePatches, rows };
}

export async function exportRomMigration(plan: MigrationPlan): Promise<{ bytes: Uint8Array; rows: MigrationRow[] }> {
  const target = new NintendoDSRom(plan.target.bytes, { fileData: "view" });
  if (!plan.patches.length && !plan.additions.size && target.filenames.idOf(HISTORY_PATH) === undefined) {
    const replacements = new Map([...plan.files].map(([path, bytes]) => [target.fileId(path), bytes]));
    return { bytes: replacements.size ? target.save({ files: replacements, preserveDataLayout: true }) : plan.target.bytes, rows: plan.rows };
  }
  const { loadProjectFromRomBytes, refreshDecodedTextState } = await import("./loader");
  const { exportModifiedRom } = await import("./exportRom");
  const project = await loadProjectFromRomBytes(plan.target.bytes, plan.target.name, { selectedNarcs: ["trdata", "trpok"] });
  const rom = new NintendoDSRom(project.originalRomBytes ?? plan.target.bytes, { fileData: "view" });
  const rows = await applyMigrationPatches(project, plan.patches.filter((patch) => patch.beforeFiles), plan.rows);
  for (const [path, bytes] of plan.files) replaceRomFile(project, rom, rom.fileId(path), bytes);
  for (const [path, bytes] of plan.additions) addRomFile(project, path, bytes);
  if (plan.files.has("a/0/0/2") || plan.files.has("a/0/0/3")) refreshDecodedTextState(project);
  refreshProjectSessionIndexes(project);
  const installed = await applyMigrationPatches(project, plan.patches.filter((patch) => !patch.beforeFiles), rows);
  return { bytes: await exportModifiedRom(project), rows: installed };
}
