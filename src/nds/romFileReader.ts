import { readAscii, readU16, readU32 } from "./binary";
import { decompressCode } from "./codeCompression";
import { Folder } from "./fnt";

export type RomRangeReader = (offset: number, length: number) => Uint8Array | Promise<Uint8Array>;
export type NitroFsRom = { gameCode: string; revision: number; readFile(path: string): Promise<Uint8Array> };
export type NitroFsRomReader = NitroFsRom & {
  hasFile(path: string): boolean;
  readArm9Overlay(id: number): Promise<Uint8Array | undefined>;
  /** Read only the named members of a NARC: its header, their FAT entries and their bytes. */
  readArchiveMembers(path: string, indices: readonly number[]): Promise<Map<number, Uint8Array>>;
};
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_MEMBER_BYTES = 4 * 1024 * 1024;

/** Read only the header, file tables and requested archives. The ROM stays in the Blob. */
export async function openNitroFsRom(blob: Blob): Promise<NitroFsRomReader> {
  const read = async (at: number, size: number) => {
    if (at + size > blob.size) throw new Error("ROM resource lies outside the file or exceeds the size limit.");
    return new Uint8Array(await blob.slice(at, at + size).arrayBuffer());
  };
  return openNitroFsFromRanges(await read(0, 0x200), read);
}

/** Share the same bounded reader between browser files, in-memory ROMs and the local file bridge. */
export async function openNitroFsFromRanges(header: Uint8Array, readRange: RomRangeReader): Promise<NitroFsRomReader> {
  if (header.length < 0x200) throw new Error("Truncated ROM header.");
  const read = async (at: number, size: number, limit: number): Promise<Uint8Array> => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(size) || at < 0 || size < 0 || size > limit) throw new Error("ROM resource lies outside the file or exceeds the size limit.");
    const bytes = await readRange(at, size);
    if (bytes.length !== size) throw new Error("Truncated ROM resource.");
    return bytes;
  };
  const [fnt, fat] = await Promise.all([
    read(readU32(header, 0x40), readU32(header, 0x44), 1024 * 1024),
    read(readU32(header, 0x48), readU32(header, 0x4c), 1024 * 1024),
  ]);
  if (fnt.length < 8 || !fat.length || fat.length % 8) throw new Error("Invalid ROM file tables.");
  const folderCount = readU16(fnt, 6), visited = new Set<number>();
  if (!folderCount || folderCount > 4096 || folderCount * 8 > fnt.length) throw new Error("Invalid ROM directory table.");
  const folder = (id: number): Folder => {
    if (id >= folderCount || visited.has(id)) throw new Error("Invalid or cyclic ROM directory table.");
    visited.add(id);
    const result = new Folder({ firstId: readU16(fnt, id * 8 + 4) });
    let at = readU32(fnt, id * 8);
    if (at < folderCount * 8 || at >= fnt.length) throw new Error("Invalid ROM directory offset.");
    while (at < fnt.length) {
      const control = fnt[at++];
      if (!control) return result;
      const size = control & 127;
      if (!size || at + size + (control & 128 ? 2 : 0) > fnt.length) throw new Error("Truncated ROM filename table.");
      const name = readAscii(fnt, at, size); at += size;
      if (control & 128) {
        const child = readU16(fnt, at); at += 2;
        if (child < 0xf000) throw new Error("Invalid ROM folder ID.");
        result.folders.push([name, folder(child - 0xf000)]);
      } else result.files.push(name);
    }
    throw new Error("Unterminated ROM directory.");
  };
  const filenames = folder(0);
  const extent = (path: string | number): { start: number; end: number } => {
    const id = typeof path === "number" ? path : filenames.idOf(path);
    if (id === undefined || id * 8 + 8 > fat.length) throw new Error(`Missing ROM resource: ${path}`);
    const start = readU32(fat, id * 8), end = readU32(fat, id * 8 + 4);
    if (end < start) throw new Error(`Invalid ROM resource: ${path}`);
    return { start, end };
  };
  return {
    gameCode: readAscii(header, 12, 4), revision: header[30],
    hasFile: (path) => filenames.idOf(path) !== undefined,
    async readArm9Overlay(id) {
      const table = await read(readU32(header, 0x50), readU32(header, 0x54), 4096 * 32);
      for (let row = 0; row + 32 <= table.length; row += 32) {
        if (readU32(table, row) !== id) continue;
        const { start, end } = extent(readU32(table, row + 24));
        const bytes = await read(start, end - start, MAX_MEMBER_BYTES);
        return (table[row + 31] & 1) ? decompressCode(bytes, MAX_MEMBER_BYTES) : bytes;
      }
      return undefined;
    },
    async readFile(path) {
      const { start, end } = extent(path);
      return read(start, end - start, MAX_ARCHIVE_BYTES);
    },
    async readArchiveMembers(path, indices) {
      const { start, end } = extent(path);
      const part = (at: number, size: number, limit = MAX_MEMBER_BYTES): Promise<Uint8Array> => {
        if (at < 0 || at + size > end - start) throw new Error(`${path} is truncated.`);
        return read(start + at, size, limit);
      };
      const head = await part(0, 0x1c);
      if (readAscii(head, 0, 4) !== "NARC" || readAscii(head, 0x10, 4) !== "BTAF") throw new Error(`${path} is not a NARC.`);
      const fatbSize = readU32(head, 0x14), count = readU32(head, 0x18);
      if (fatbSize < 0x0c + count * 8) throw new Error(`${path} has an invalid file table.`);
      const members = new Map<number, Uint8Array>();
      if (!indices.length) return members;
      if (indices.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) throw new Error(`${path} has no member ${indices.find((index) => index >= count) ?? indices[0]}.`);
      const first = Math.min(...indices), last = Math.max(...indices);
      const entries = await part(0x1c + first * 8, (last - first + 1) * 8);
      const fntb = await part(0x10 + fatbSize, 8);
      if (readAscii(fntb, 0, 4) !== "BTNF") throw new Error(`${path} has an invalid name table.`);
      // Payload offsets count from the declared FIMG data, even where GMIF sits four bytes early.
      const declared = 0x10 + fatbSize + readU32(fntb, 4);
      const fimg = await part(declared - 4, 8);
      if (readAscii(fimg, 4, 4) !== "GMIF" && readAscii(fimg, 0, 4) !== "GMIF") throw new Error(`${path} has no file data block.`);
      for (const index of new Set(indices)) {
        const from = readU32(entries, (index - first) * 8), to = readU32(entries, (index - first) * 8 + 4);
        if (to < from) throw new Error(`${path} member ${index} is invalid.`);
        members.set(index, await part(declared + 8 + from, to - from));
      }
      return members;
    },
  };
}
