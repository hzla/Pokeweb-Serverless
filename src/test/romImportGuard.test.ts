import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readRomFileGameCode, rejectBoundlessBlackRom } from "../ui/romImportGuard";

function romHeader(gameCode: string): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(16);
  header.set(new TextEncoder().encode(gameCode), 12);
  return header;
}

describe("ROM import guard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects the blocked game code and cancels a pending read", async () => {
    const alert = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal("window", { alert });
    const gameCode = await readRomFileGameCode(new Blob([romHeader("IMWE")]));

    expect(rejectBoundlessBlackRom(gameCode, cancel)).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(alert.mock.calls).toEqual([["lmao no"]]);
  });

  it.each(["IRBO", "IRAO", "IREO", "IRDO"])("allows the retail game code %s", (gameCode) => {
    const cancel = vi.fn();
    expect(rejectBoundlessBlackRom(gameCode, cancel)).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("blocks direct ROM loads before parsing the rest of the image", async () => {
    await expect(loadProjectFromRomBytes(romHeader("IMWE"))).rejects.toThrow("Pokeweb does not support this ROM.");
  });
});
