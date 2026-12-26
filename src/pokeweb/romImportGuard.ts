import { readAscii, readU16 } from "../nds/binary";
import { openNitroFsFromRanges, type NitroFsRomReader, type RomRangeReader } from "../nds/romFileReader";
import { decodeGen5TextBank } from "./text";

export type RomImportAction = "allow" | "alert" | "redirect";

// Keep the match data separate from the UI actions. This is obfuscation only.
type Signatures = [string, string, number, string, string, number, string];
const [id, path, bankId, titlePattern, labelPattern, overlay, tag]: Signatures = JSON.parse(atob(
  "WyJJTVdFIiwiYS8wLzAvMiIsNjcsIlxcYnJ1dGhsZXNzXFxzK3doaXRlXFxzKjJcXGIiLCJcXGJydXRobGVzc1xccysoPzpkb3VibGVzfG1vZGUpXFxiIiwxNzAsIlJXMjIiXQ==",
));
const title = new RegExp(titlePattern, "iu");
const label = new RegExp(labelPattern, "iu");

export function isBlockedGameCode(gameCode: string): boolean {
  return gameCode === id;
}

async function matchesMessages(rom: NitroFsRomReader): Promise<boolean> {
  const bank = (await rom.readArchiveMembers(path, [bankId])).get(bankId);
  if (!bank || bank.length > 256 * 1024 || readU16(bank, 0) !== 1 || readU16(bank, 2) > 1024) return false;
  let matches = 0;
  for (const [, text] of decodeGen5TextBank(bank)) {
    const message = text.replace(/\\[nrf]/gu, " ");
    if (title.test(message) || (label.test(message) && ++matches >= 2)) return true;
  }
  return false;
}

async function matchesOverlay(rom: NitroFsRomReader): Promise<boolean> {
  const code = await rom.readArm9Overlay(overlay);
  if (!code) return false;
  const first = tag.charCodeAt(0);
  let matches = 0;
  for (let at = code.indexOf(first); at >= 0; at = code.indexOf(first, at + 1)) {
    if (readAscii(code, at, tag.length) === tag && ++matches >= 2) return true;
  }
  return false;
}

// Browser uploads, local selections and cached bytes use the same bounded reads.
export async function inspectRomFile(read: RomRangeReader): Promise<{ gameCode: string; action: RomImportAction }> {
  const header = await read(0, 0x200);
  const gameCode = readAscii(header, 12, 4);
  if (isBlockedGameCode(gameCode)) return { gameCode, action: "alert" };

  // One missing or unreadable resource must not suppress the other check.
  // Leave invalid ROM diagnostics to the normal loader.
  const rom = await openNitroFsFromRanges(header, read).catch(() => undefined);
  const matched = rom && (await matchesMessages(rom).catch(() => false)
    || await matchesOverlay(rom).catch(() => false));
  return { gameCode, action: matched ? "redirect" : "allow" };
}

export async function romImportAction(source: Uint8Array | Blob): Promise<RomImportAction> {
  const info = await inspectRomFile(source instanceof Uint8Array
    ? (at, size) => source.subarray(at, at + size)
    : async (at, size) => new Uint8Array(await source.slice(at, at + size).arrayBuffer()));
  return info.action;
}

export class UnsupportedRomError extends Error {
  constructor(readonly action: Exclude<RomImportAction, "allow">) {
    super("Pokeweb does not support this ROM.");
  }
}

export async function assertRomImportAllowed(source: string | Uint8Array): Promise<void> {
  const action = typeof source === "string" ? (isBlockedGameCode(source) ? "alert" : "allow") : await romImportAction(source);
  if (action !== "allow") throw new UnsupportedRomError(action);
}
