import { crc16, readU16, readU32, writeU16 } from "./binary";

const ENGLISH_TITLE_OFFSET = 0x340;
const TITLE_BYTES = 0x100;
const BANNER_SIZES: ReadonlyMap<number, number> = new Map([
  [1, 0x840], [2, 0x940], [3, 0xa40], [0x103, 0x23c0],
]);
export const LAUNCHER_TITLE_MAX_LENGTH = TITLE_BYTES / 2 - 1;

export function normalizeLauncherTitle(value: string): string {
  const title = value.replace(/\r\n?/gu, "\n").trim();
  if (title.length > LAUNCHER_TITLE_MAX_LENGTH) throw new Error("Use at most 127 UTF-16 code units for the launcher title.");
  if (title.split("\n").length > 3) throw new Error("Use at most three lines for the launcher title.");
  if (/[\x00-\x09\x0b-\x1f\x7f\ud800-\udfff]/u.test(title)) throw new Error("The launcher title contains unsupported characters.");
  return title;
}

export function readEnglishLauncherTitle(rom: Uint8Array): string | undefined {
  const offset = readU32(rom, 0x68);
  if (!offset) return undefined;
  const size = BANNER_SIZES.get(readU16(rom, offset));
  if (!size || offset + size > rom.length) return undefined;
  let title = "";
  for (let at = offset + ENGLISH_TITLE_OFFSET; at < offset + ENGLISH_TITLE_OFFSET + TITLE_BYTES; at += 2) {
    const value = readU16(rom, at);
    if (!value) break;
    title += String.fromCharCode(value);
  }
  return title;
}

export function renameEnglishLauncherTitle(banner: Uint8Array, value: string): Uint8Array {
  const title = normalizeLauncherTitle(value);
  if (!title) return banner;
  const version = readU16(banner, 0);
  const size = BANNER_SIZES.get(version);
  if (!size || banner.length < size) throw new Error("This ROM has no supported launcher banner to rename.");
  const output = banner.slice();
  output.fill(0, ENGLISH_TITLE_OFFSET, ENGLISH_TITLE_OFFSET + TITLE_BYTES);
  for (let i = 0; i < title.length; i += 1) writeU16(output, ENGLISH_TITLE_OFFSET + i * 2, title.charCodeAt(i));
  writeU16(output, 2, crc16(output.subarray(0x20, 0x840)));
  if (version >= 2) writeU16(output, 4, crc16(output.subarray(0x20, 0x940)));
  if (version >= 3) writeU16(output, 6, crc16(output.subarray(0x20, 0xa40)));
  return output;
}
