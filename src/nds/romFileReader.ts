import { readAscii, readU16, readU32 } from "./binary";
import { Folder } from "./fnt";

export type NitroFsRom = { gameCode: string; revision: number; readFile(path: string): Promise<Uint8Array> };
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;

/** Read only the header, file tables and requested archives. The ROM stays in the Blob. */
export async function openNitroFsRom(blob: Blob): Promise<NitroFsRom> {
  const read = async (at: number, size: number, limit: number): Promise<Uint8Array> => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(size) || at < 0 || size < 0 || size > limit || at + size > blob.size) throw new Error("ROM resource lies outside the file or exceeds the size limit.");
    return new Uint8Array(await blob.slice(at, at + size).arrayBuffer());
  };
  const header = await read(0, 0x200, 0x200);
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
  return {
    gameCode: readAscii(header, 12, 4), revision: header[30],
    async readFile(path) {
      const id = filenames.idOf(path);
      if (id === undefined || id * 8 + 8 > fat.length) throw new Error(`Missing ROM resource: ${path}`);
      const start = readU32(fat, id * 8), end = readU32(fat, id * 8 + 4);
      return read(start, end - start, MAX_ARCHIVE_BYTES);
    },
  };
}
