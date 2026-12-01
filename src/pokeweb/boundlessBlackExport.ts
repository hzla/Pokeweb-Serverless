import { align, readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { addFilePath, saveFnt } from "../nds/fnt";
import { NARC, replaceNarcMembers } from "../nds/narc";
import { crc16, type NintendoDSRom } from "../nds/rom";
import { validateDsRomSections } from "../nds/romValidation";
import { BOUNDLESS_BLACK_EDITABLE_ARCHIVES, BOUNDLESS_BLACK_STANDARD_MART_COUNT } from "./boundlessBlack";
import { prepareBoundlessBlackPatches } from "./boundlessBlackPatchModel";
import { BW2_NARCS, HEADER_NARCS } from "./constants";
import type { ExportModifiedRomOptions } from "./exportRom";
import { materializeProjectEdits } from "./projectMaterialize";
import type { ProjectState } from "./projectStore";

export async function exportBoundlessBlack(
  project: ProjectState, source: Uint8Array, rom: NintendoDSRom, arm9: Uint8Array, options: ExportModifiedRomOptions,
): Promise<Uint8Array> {
  if (options.frostCompatibility || options.forDsi === true || (options.minimumRomLength ?? 0) > source.length) {
    throw new Error("Boundless Black exports use the original ROM layout in DS mode.");
  }
  if (project.arm9Dirty || project.tms?.dirty || project.patches?.arm9OverlayTable ||
      project.patches?.dirtyOverlayIds.length || project.starters?.dirtyOverlayIds.length ||
      project.pwanAnimations?.dirty || project.trainerPwanAnimations?.dirty ||
      Object.keys(project.codeInjection ?? {}).length || Object.keys(project.map3dAreaEdits ?? {}).length ||
      Object.keys(project.fileSystem?.replacements ?? {}).length ||
      Object.keys(project.fileSystem?.additions ?? {}).length || Object.keys(project.fileSystem?.tombstones ?? {}).length) {
    throw new Error("Boundless Black supports edits to existing data records. Revert staged native or file-system changes before exporting.");
  }

  const dirtyStores = Object.values(project.narcs).filter((store) => store.structureDirty || store.dirty.size);
  for (const store of dirtyStores) {
    const path = [...HEADER_NARCS, ...BW2_NARCS].find((definition) => definition.name === store.name)?.path;
    if (!BOUNDLESS_BLACK_EDITABLE_ARCHIVES.has(store.name) || store.structureDirty ||
        path !== store.sourcePath || rom.filenames.idOf(path) !== store.fileId || store.fileId < rom.filenames.firstId) {
      throw new Error(`Boundless Black cannot export structural or unsupported edits to ${store.name}.`);
    }
    if (store.rawFiles.length !== readU32(rom.files[store.fileId], 0x18)) {
      throw new Error(`Boundless Black requires the original member count for ${store.name}.`);
    }
    if (store.name === "marts" && [...store.dirty].some((id) => id >= BOUNDLESS_BLACK_STANDARD_MART_COUNT)) {
      throw new Error("Boundless Black supports edits to standard mart inventories.");
    }
  }
  const pending = project.session.pendingBoundlessBlackPatches ?? [];
  if (!dirtyStores.length && !pending.length) return source;

  validateDsRomSections(source);
  const patches = pending.length ? await prepareBoundlessBlackPatches(rom, arm9, pending) : undefined;
  materializeProjectEdits(project);
  const fatAt = readU32(source, 0x48);
  const fatSize = readU32(source, 0x4c);
  const fat = new Uint8Array(fatSize + (patches?.additions.size ?? 0) * 8);
  fat.set(source.subarray(fatAt, fatAt + fatSize));
  const used = readU32(source, 0x80);
  const nativeEnd = readU32(source, 0x20) + rom.arm9.length;
  // Boundless Black keeps its TWL binaries and digest data after the DS filesystem.
  // Append beyond the full TWL image so those bytes stay in place.
  let end = Math.max(used, nativeEnd, readU32(source, 0x210));
  for (let id = 0; id < rom.files.length; id++) end = Math.max(end, readU32(source, fatAt + id * 8 + 4));
  const payloadEnd = end;
  const writes: { bytes: Uint8Array; start: number }[] = [];
  const append = (bytes: Uint8Array) => {
    const start = align(end, 0x200);
    end = start + bytes.length;
    writes.push({ bytes, start });
    return start;
  };
  const stageFile = (id: number, bytes: Uint8Array) => {
    const slot = id * 8;
    const existing = rom.files[id];
    const fits = existing && bytes.length <= existing.length;
    const start = fits ? readU32(fat, slot) : append(bytes);
    if (fits) writes.push({ bytes, start });
    writeU32(fat, slot, start);
    writeU32(fat, slot + 4, start + bytes.length);
  };
  for (const store of dirtyStores) {
    const original = rom.files[store.fileId];
    const members = new Map([...store.dirty].map((id) => [id, store.rawFiles[id]]));
    if ([...members.values()].some((bytes) => !bytes)) throw new Error(`Boundless Black requires every original member of ${store.name}.`);
    if (store.name === "mart_counts") {
      const sourceCounts = new NARC(original).files[0];
      const counts = store.rawFiles[0];
      if (counts.length !== sourceCounts.length ||
          counts.subarray(BOUNDLESS_BLACK_STANDARD_MART_COUNT).some((byte, offset) => byte !== sourceCounts[BOUNDLESS_BLACK_STANDARD_MART_COUNT + offset])) {
        throw new Error("The custom Boundless Black shop counts must match the source ROM.");
      }
    }
    const bytes = replaceNarcMembers(original, members);
    if (bytes === original) continue;
    stageFile(store.fileId, bytes);
  }

  let patchedArm9At = 0;
  let fntSize = readU32(source, 0x44);
  if (patches) {
    for (const [id, bytes] of patches.files) stageFile(id, bytes);
    if (patches.additions.size) {
      let filenames = rom.filenames;
      let nextId = rom.files.length;
      for (const [path, bytes] of patches.additions) {
        filenames = addFilePath(filenames, path, nextId);
        stageFile(nextId++, bytes);
      }
      const names = saveFnt(filenames), fntAt = readU32(source, 0x40);
      const fitsTable = (start: number, originalSize: number, length: number, limit: number) =>
        start + length <= limit && source.subarray(start + originalSize, start + length).every((byte) => byte === 0xff);
      if (!fitsTable(fntAt, fntSize, names.length, fatAt) ||
          !fitsTable(fatAt, fatSize, fat.length, readU32(source, 0x68))) {
        throw new Error("The Boundless Black patches exceed the available filesystem table padding.");
      }
      fntSize = names.length;
      writes.push({ bytes: names, start: fntAt });
    }
    writes.push({ bytes: patches.overlayTable, start: readU32(source, 0x50) });
    patchedArm9At = append(patches.arm9);
  }
  if (!writes.length) return source;
  end = align(end, 4);
  if (end > source.length || source.subarray(payloadEnd, end).some((byte) => byte !== 0xff && byte !== 0)) {
    throw new Error("The Boundless Black edits exceed the available ROM padding.");
  }
  const out = new Uint8Array(source.length);
  out.set(source);
  out.set(fat, fatAt);
  for (const { bytes, start } of writes) out.set(bytes, start);
  if (patches) {
    writeU32(out, 0x20, patchedArm9At);
    writeU32(out, 0x2c, patches.arm9.length);
    writeU32(out, 0x44, fntSize);
    writeU32(out, 0x4c, fat.length);
  }
  if (end > payloadEnd || patches) {
    writeU32(out, 0x80, end);
    // DS-mode cartridge reads must stay below the DSi region boundary.
    const region = Math.ceil(end / 0x80000);
    for (const offset of [0x90, 0x92]) writeU16(out, offset, Math.max(readU16(source, offset), region));
    writeU16(out, 0x15e, crc16(out.subarray(0, 0x15e)));
  }
  return out;
}
