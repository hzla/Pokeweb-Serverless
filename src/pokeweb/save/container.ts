/**
 * The file a save comes in. A raw save is the 512 KiB flash image. DeSmuME's .dsv is the same image followed by a text
 * footer and a binary trailer; the trailer is kept byte for byte and written back unchanged. Emulator savestates hold
 * running game state, not a save, and are refused.
 */
import { SAVE_FILE_SIZE } from "../itemSaveFormat";

export type SaveContainer = {
  kind: "sav" | "dsv";
  name: string;
  /** The 512 KiB flash image. */
  raw: Uint8Array;
  /** Everything after the image in a .dsv (its footer), kept as it was. */
  trailer: Uint8Array;
};

const DSV_FOOTER = "|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:";
const DSV_COOKIE = "|-DESMUME SAVE-|";

function indexOf(bytes: Uint8Array, text: string, from = 0): number {
  const pattern = new TextEncoder().encode(text);
  outer: for (let at = from; at <= bytes.length - pattern.length; at++) {
    for (let i = 0; i < pattern.length; i++) if (bytes[at + i] !== pattern[i]) continue outer;
    return at;
  }
  return -1;
}

export function openSaveContainer(bytes: Uint8Array, name: string): SaveContainer {
  if (/\.(dst|ds\d|mst|state)$/iu.test(name)) {
    throw new Error("That's an emulator savestate, not a save. Use the game's own save file (.sav or .dsv).");
  }
  if (bytes.length === SAVE_FILE_SIZE) return { kind: "sav", name, raw: bytes.slice(), trailer: new Uint8Array() };
  if (bytes.length > SAVE_FILE_SIZE && indexOf(bytes, DSV_COOKIE, SAVE_FILE_SIZE) >= 0) {
    const footer = indexOf(bytes, DSV_FOOTER, SAVE_FILE_SIZE);
    if (footer !== SAVE_FILE_SIZE) {
      throw new Error("This DeSmuME save's flash image isn't 512 KiB. Black, White, Black 2 and White 2 saves are 512 KiB.");
    }
    return { kind: "dsv", name, raw: bytes.slice(0, SAVE_FILE_SIZE), trailer: bytes.slice(SAVE_FILE_SIZE) };
  }
  if (bytes.length === 2 * SAVE_FILE_SIZE) {
    throw new Error("This file is 1 MiB. Black, White, Black 2 and White 2 saves are 512 KiB; trim it to the first 512 KiB, or export a .sav from the emulator.");
  }
  throw new Error(`This file is ${bytes.length.toLocaleString("en-US")} bytes. Expected a 512 KiB .sav or a DeSmuME .dsv.`);
}

/** The file to download: the edited image in the same container. */
export function buildSaveContainer(container: SaveContainer, raw: Uint8Array): Uint8Array {
  if (raw.length !== SAVE_FILE_SIZE) throw new Error("The edited save has the wrong size.");
  if (container.kind === "sav") return raw.slice();
  const out = new Uint8Array(raw.length + container.trailer.length);
  out.set(raw, 0);
  out.set(container.trailer, raw.length);
  return out;
}

/** The download's name: the original's, marked as edited. */
export function editedSaveName(name: string): string {
  const match = /^(.*?)(\.[^.]+)?$/u.exec(name);
  const stem = (match?.[1] || "save").replace(/ \(edited( \d+)?\)$/u, "");
  return `${stem} (edited)${match?.[2] ?? ".sav"}`;
}
