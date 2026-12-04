import { readAscii } from "../nds/binary";
import { BOUNDLESS_BLACK_GAME_CODE } from "../pokeweb/boundlessBlack";

export async function readRomFileGameCode(file: Blob): Promise<string> {
  const code = new Uint8Array(await file.slice(12, 16).arrayBuffer());
  return readAscii(code, 0, 4);
}

export function rejectBoundlessBlackRom(gameCode: string, cancel?: () => void): boolean {
  if (gameCode !== BOUNDLESS_BLACK_GAME_CODE) return false;
  cancel?.();
  window.alert("lmao no");
  return true;
}
