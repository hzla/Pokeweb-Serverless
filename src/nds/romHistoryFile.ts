import { align, crc16, equalBytes, readU16, readU32, writeU16, writeU32 } from "./binary";
import { planDsiDigest, readDsiDigestSource, writeDsiDigest } from "./dsiDigest";
import { addFilePath, saveFnt } from "./fnt";
import { NintendoDSRom, relocateModcryptAreas, romDeviceCapacityByte } from "./rom";

// A dedicated directory can be appended without shifting any game's file IDs.
// Preserve the clean export's tables in place. Removing the wrapper restores
// its header and rejoins the NTR and TWL ranges without another ROM repack.
export const HISTORY_PATH = "zz_pokeweb_history/history.bin";
export const SAVED_HEADER = 0x400;
const REGION = 0x80000;

function splitAt(bytes: Uint8Array, size: number): number {
  if (bytes[0x12] !== 2 || !readU32(bytes, 0x210) || !(readU32(bytes, 0x1cc) || readU32(bytes, 0x1dc))) return size;
  const start = readU16(bytes, 0x92) * REGION;
  if (!start || start >= size) throw new Error("Cannot locate the DSi region for version history.");
  return start;
}

export function embedHistoryFile(clean: Uint8Array, file: Uint8Array): Uint8Array {
  const rom = new NintendoDSRom(clean, { fileData: "view" });
  if (rom.files.length >= 65535 || rom.filenames.folders.some(([name]) => name === HISTORY_PATH.split("/")[0]))
    throw new Error("No free NitroFS slot for version history.");
  const names = saveFnt(addFilePath(rom.filenames, HISTORY_PATH, rom.files.length));
  if (readU16(names, 6) > 4096) throw new Error("Too many NitroFS directories for version history.");
  const split = splitAt(clean, clean.length);
  const twl = split < clean.length;
  const digest = twl ? readDsiDigestSource(clean) : undefined;
  const oldFat = readU32(clean, 0x48), fatSize = readU32(clean, 0x4c);
  if (fatSize !== rom.files.length * 8 || oldFat + fatSize > split) throw new Error("Invalid ROM file table.");
  for (let i = 0; i < fatSize; i += 8) {
    if (readU32(clean, oldFat + i + 4) > split) throw new Error("A game file overlaps the DSi region.");
  }
  const fnt = align(split, 512), fat = align(fnt + names.length, 512);
  const at = align(fat + fatSize + 8, 512);
  const end = align(at + file.length, 4);
  const layout = digest && planDsiDigest(digest, end);
  const appEnd = layout?.end ?? end;
  const tail = twl ? align(appEnd, REGION) : appEnd;
  const length = tail + clean.length - split;
  const capacity = romDeviceCapacityByte(length, clean[0x14]);
  const out = new Uint8Array(length);
  out.set(clean.subarray(0, split));
  out.set(names, fnt);
  out.set(clean.subarray(oldFat, oldFat + fatSize), fat);
  out.set(file, at);
  out.set(clean.subarray(split), tail);
  writeU32(out, fat + fatSize, at);
  writeU32(out, fat + fatSize + 4, at + file.length);
  writeU32(out, 0x40, fnt);
  writeU32(out, 0x44, names.length);
  writeU32(out, 0x48, fat);
  writeU32(out, 0x4c, fatSize + 8);
  writeU32(out, 0x80, appEnd);
  out[0x14] = capacity;
  if (out[0x12] === 2) {
    writeU16(out, 0x90, Math.ceil(appEnd / REGION));
    writeU16(out, 0x92, Math.ceil(appEnd / REGION));
  }
  if (twl) {
    for (const field of [0x1c0, 0x1d0]) {
      const offset = readU32(clean, field);
      if (offset) writeU32(out, field, offset + tail - split);
    }
    writeU32(out, 0x210, length);
    relocateModcryptAreas(clean, out);
    if (digest && layout) writeDsiDigest(out, digest, layout, tail);
  }
  writeU16(out, 0x15e, crc16(out.subarray(0, 0x15e)));
  return out;
}

export function unwrapHistoryFile(bytes: Uint8Array, header: Uint8Array, size: number): Uint8Array {
  if (size < SAVED_HEADER || size >= bytes.length || header.length !== SAVED_HEADER) throw new Error("Invalid history ROM size.");
  const split = splitAt(header, size), tail = splitAt(bytes, bytes.length);
  if (align(split, 512) !== readU32(bytes, 0x40) || tail < split || bytes.length - tail !== size - split)
    throw new Error("The ROM layout changed outside Pokeweb. Cannot safely separate its history.");
  const clean = new Uint8Array(size);
  clean.set(bytes.subarray(0, split));
  // Restore only fields the wrapper rewrites. External edits to the title,
  // ARM entry points, flags, etc. must still trigger the image hash check.
  const restore = (offset: number, length: number) => clean.set(header.subarray(offset, offset + length), offset);
  restore(0x14, 1);
  restore(0x40, 16);
  restore(0x80, 4);
  restore(0x15e, 2);
  if (header[0x12] === 2) restore(0x90, 4);
  if (split < size) {
    restore(0x1c0, 4);
    restore(0x1d0, 4);
    restore(0x210, 4);
    restore(0x220, 4);
    restore(0x228, 4);
    restore(0x1e0, 32);
    restore(0x328, 20);
  }
  clean.set(bytes.subarray(tail), split);
  return clean;
}

// External tools may change only the active file tables. Check them against
// the verified image before discarding the wrapper's relocated copies.
export function verifyHistoryTables(development: NintendoDSRom, clean: NintendoDSRom): void {
  const before = readU32(clean.data, 0x48), after = readU32(development.data, 0x48);
  const length = clean.files.length * 8;
  if (clean.filenames.idOf(HISTORY_PATH) !== undefined ||
      development.files.length !== clean.files.length + 1 ||
      !equalBytes(clean.data.subarray(before, before + length), development.data.subarray(after, after + length)) ||
      !equalBytes(development.fntData, saveFnt(addFilePath(clean.filenames, HISTORY_PATH, clean.files.length)))) {
    throw new Error("The development ROM's file tables changed. Open an intact copy to restore its history.");
  }
}

// An external editor may have moved files, so the original FAT cannot be
// restored over the live one. Repack from the edited tables in that case.
export function stripRepackedHistory(input: NintendoDSRom): Uint8Array {
  const rom = new NintendoDSRom(input.data, { fileData: "view" });
  const id = rom.fileId(HISTORY_PATH);
  const folders = rom.filenames.folders;
  const index = folders.findIndex(([name]) => name === HISTORY_PATH.split("/")[0]);
  const folder = folders[index]?.[1];
  if (!folder || folder.files.length !== 1 || folder.folders.length || id >= rom.files.length)
    throw new Error("The history directory contains other files. Cannot safely separate it.");
  folders.splice(index, 1);
  // An external tool may have added files after ours. Keep their numeric IDs.
  if (id === rom.files.length - 1) rom.files.pop();
  else rom.files[id] = new Uint8Array();
  return rom.save({ filenames: rom.filenames, preserveBw2PmcLayout: true });
}

export function refreshEditedHeader(bytes: Uint8Array): void {
  if (splitAt(bytes, bytes.length) < bytes.length) {
    const digest = readDsiDigestSource(bytes);
    if (digest) {
      const layout = planDsiDigest(digest, readU32(bytes, 0x1f0));
      if (layout.blockOffset !== readU32(bytes, 0x1f8) || layout.end > digest.regionStart)
        throw new Error("Cannot safely rebuild the external ROM's DSi tables.");
      writeDsiDigest(bytes, digest, layout, digest.regionStart);
      const banner = readU32(bytes, 0x68), size = readU32(bytes, 0x208);
      if (banner && size && banner + size <= bytes.length) digest.hmac.digest(bytes.subarray(banner, banner + size), bytes, 0x33c);
    }
  }
  writeU16(bytes, 0x15e, crc16(bytes.subarray(0, 0x15e)));
}
