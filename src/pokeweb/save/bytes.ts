/** Little-endian reads and writes for the save editor's codecs (the shared ones from nds/binary, under short names). */
import { readU16, readU32, writeU16, writeU32 } from "../../nds/binary";

export const u16 = readU16;
export const u32 = readU32;
export const put16 = writeU16;
export const put32 = writeU32;

/** The game's text: UTF-16 code units ended by 0xffff, with its own codes for the gender signs. */
const FROM_GAME: Record<number, string> = { 0x246d: "♂", 0x246e: "♀" };
const TO_GAME: Record<string, number> = { "♂": 0x246d, "♀": 0x246e };

export function readGameString(data: Uint8Array, at: number, byteLength: number): string {
  let out = "";
  for (let p = at; p + 1 < at + byteLength; p += 2) {
    const code = u16(data, p);
    if (code === 0xffff || code === 0) break;
    out += FROM_GAME[code] ?? String.fromCharCode(code);
  }
  return out;
}

/** Writes a name and its terminator, zero-filling the rest of the field, as the game does. */
export function writeGameString(data: Uint8Array, at: number, byteLength: number, value: string, maxChars: number): void {
  data.fill(0, at, at + byteLength);
  let p = at;
  for (const char of [...value].slice(0, maxChars)) {
    if (p + 2 > at + byteLength) break;
    put16(data, p, TO_GAME[char] ?? char.charCodeAt(0));
    p += 2;
  }
  if (p + 2 <= at + byteLength) put16(data, p, 0xffff);
}

/** CRC-16 with the reflected polynomial 0xa001 (C-Gear Quick Actions records). */
export function crc16Reflected(data: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc & 0xffff;
}

export const hex = (value: number, width = 4): string => `0x${value.toString(16).toUpperCase().padStart(width, "0")}`;
