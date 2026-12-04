import { readAscii } from "../nds/binary";
import { isBoundlessBlackRom } from "../pokeweb/romImportGuard";

export async function readRomFileGameCode(file: Blob): Promise<string> {
  const code = new Uint8Array(await file.slice(12, 16).arrayBuffer());
  return readAscii(code, 0, 4);
}

export function rejectBoundlessBlackRom(gameCode: string, cancel?: () => void): boolean {
  if (!isBoundlessBlackRom(gameCode)) return false;
  cancel?.();
  window.alert("lmao no");
  return true;
}
