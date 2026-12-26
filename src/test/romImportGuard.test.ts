import { afterEach, describe, expect, it, vi } from "vitest";
import { readU32, writeU32 } from "../nds/binary";
import { compressCode } from "../nds/codeCompression";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { encodeGen5TextBank } from "../pokeweb/text";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { openLocalRomFile } from "../pokeweb/localRomBridge";
import { reconnectActiveRom } from "../pokeweb/persistence";
import { inspectRomFile, romImportAction, UnsupportedRomError } from "../pokeweb/romImportGuard";
import { rejectUnsupportedRom, rejectUnsupportedRomFile } from "../ui/romImportGuard";
import { makeEditProject } from "./fixtures/editProject";

const blockedCode = atob("SU1XRQ==");
const tag = atob("UlcyMg==");
const label = atob("UnV0aGxlc3M=");
const destination = atob("aHR0cHM6Ly9iaXRseS5jb20vOThLOGVI");

function stubBrowser() {
  const alert = vi.fn();
  const link = { click: vi.fn() };
  vi.stubGlobal("window", { alert });
  vi.stubGlobal("document", { createElement: () => link });
  return { alert, link };
}

function romHeader(gameCode: string, size = 16): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(size);
  header.set(new TextEncoder().encode(gameCode), 12);
  return header;
}

function white2(options: {
  messages?: string[]; tags?: number; compressed?: boolean; relocated?: boolean; gameCode?: string;
} = {}) {
  const { messages = ["Normal Mode"], tags = 0, compressed, relocated, gameCode = "IRDO" } = options;
  const rom = new NintendoDSRom(romHeader(gameCode, 0x4000));
  rom.arm9 = new Uint8Array(relocated ? 0x5000 : 64);
  const archive = new NARC();
  archive.files = Array.from({ length: 68 }, () => new Uint8Array());
  archive.files[0] = new Uint8Array(relocated ? 0x10000 : 0);
  archive.files[67] = encodeGen5TextBank(messages.map((text, index) => [`0_${index}`, text, 0]));
  const code = new Uint8Array(relocated ? 0x2000 : 0x400);
  for (let i = 0; i < tags; i++) code.set(new TextEncoder().encode(tag), (relocated ? 1540 : 24) + i * 96);
  const overlay = compressed ? compressCode(code) : code;
  const files: Array<{ path: string; bytes: Uint8Array }> = relocated ? [{ path: "padding.bin", bytes: new Uint8Array(0x8000) }] : [];
  files.push({ path: "a/0/0/2", bytes: archive.save() });
  const table = new Uint8Array(32);
  rom.arm9OverlayTable = table;
  writeU32(table, 0, 170);
  writeU32(table, 4, 0x02100000);
  writeU32(table, 8, code.length);
  writeU32(table, 24, files.length);
  writeU32(table, 28, overlay.length | (compressed ? 0x01000000 : 0));
  files.push({ path: "overlay/170.bin", bytes: overlay });
  return new Uint8Array(rom.save({ addedFiles: files }));
}

const keyMessages = [`${label} doubles only.`, "Normal Key", `Battles stay in ${label} mode.`];

describe("ROM import guard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["alert", romHeader(blockedCode)],
    ["redirect", white2({ messages: keyMessages, tags: 5, compressed: true })],
    ["redirect", white2({ tags: 3 })],
  ] as const)("applies %s on selection and blocks the loader and reconnect without navigating again", async (action, bytes) => {
    const { alert, link } = stubBrowser();
    const file = new File([bytes], "retail.nds");
    const fullRead = vi.spyOn(file, "arrayBuffer");
    expect(await rejectUnsupportedRomFile(file)).toBe(true);
    expect(fullRead).not.toHaveBeenCalled();
    await expect(loadProjectFromRomBytes(bytes, file.name)).rejects.toMatchObject({ action, message: "Pokeweb does not support this ROM." });
    await expect(reconnectActiveRom(makeEditProject(), bytes, file.name)).rejects.toThrow(UnsupportedRomError);
    if (action === "alert") {
      expect(alert.mock.calls).toEqual([["lmao no"]]);
      expect(link.click).not.toHaveBeenCalled();
    } else {
      expect(alert).not.toHaveBeenCalled();
      expect(link).toMatchObject({ href: destination, rel: "noreferrer", referrerPolicy: "no-referrer", target: "_self" });
      expect(link.click).toHaveBeenCalledOnce();
    }
  });

  it("rejects cached projects and remembered files without trapping the user on return", async () => {
    const { alert, link } = stubBrowser();
    expect(await rejectUnsupportedRomFile(white2({ tags: 3 }), "restore")).toBe(true);
    expect(rejectUnsupportedRom(new UnsupportedRomError("redirect"), "restore")).toBe(true);
    expect(link.click).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it.each(["IRBO", "IRAO", "IREO", "IRDO"])("allows the retail game code %s", async (gameCode) => {
    expect(rejectUnsupportedRom(gameCode)).toBe(false);
    expect(await rejectUnsupportedRomFile(new Blob([romHeader(gameCode)]))).toBe(false);
  });

  it("finds reworded and reordered Key System messages after repacking, without reading the whole NARC", async () => {
    const bytes = white2({ relocated: true, gameCode: "TEST", messages: [
      "New text", `${label.toUpperCase()} MODE is active`, "More text", `${label}\\ndoubles battles`,
    ] });
    const read = vi.fn((start: number, size: number) => bytes.subarray(start, start + size));
    expect(await inspectRomFile(read)).toEqual({ gameCode: "TEST", action: "redirect" });
    expect(read.mock.calls.reduce((sum, [, size]) => sum + size, 0)).toBeLessThan(4096);
    expect(await romImportAction(bytes)).toBe("redirect");
  });

  it("recognizes an explicit title in a rewritten Key System bank", async () => {
    expect(await romImportAction(white2({ messages: [`Welcome to ${label} White 2!`] }))).toBe("redirect");
  });

  it.each([false, true])("recognizes repeated tags after translation and relocation (compressed %s)", async (compressed) => {
    const bytes = white2({ tags: 3, compressed, relocated: true });
    expect(await romImportAction(bytes)).toBe("redirect");
    expect(await romImportAction(new Blob([bytes]))).toBe("redirect");
  });

  it("checks the battle code even when the message archive is unreadable", async () => {
    const bytes = white2({ tags: 2, compressed: true });
    const fat = readU32(bytes, 0x48);
    bytes[readU32(bytes, fat)] = 0;
    expect(await romImportAction(bytes)).toBe("redirect");
  });

  it("ignores unrelated ROMs, incidental words, isolated tags and broken tables", async () => {
    const truncated = white2({ messages: keyMessages }).slice(0, 0x210);
    const oversized = white2({ messages: keyMessages });
    writeU32(oversized, 0x44, 0xffffffff);
    for (const bytes of [white2(), white2({ messages: [`A ${label.toLowerCase()} opponent.`, `${label} mode`], tags: 1 }),
      white2({ messages: [`${tag} ${tag}`], relocated: true }), truncated, oversized]) {
      expect(await romImportAction(bytes)).toBe("allow");
      expect(await rejectUnsupportedRomFile(new File([bytes], `${label.toLowerCase()}white2.nds`))).toBe(false);
    }
  });

  it.each([
    [blockedCode, "0", "", "alert"],
    ["IRDO", "1", "redirect", "redirect"],
    ["IRDO", "1", "", "alert"],
    ["IRDO", "0", "redirect", "allow"],
  ])("handles the local bridge response %s / %s / %s", async (code, blocked, hint, action) => {
    const { alert, link } = stubBrowser();
    const cancel = vi.fn();
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ cancel }), { headers: {
      "X-Pokeweb-Rom-Path": "test.nds", "X-Pokeweb-Rom-Game-Code": code,
      "X-Pokeweb-Rom-Blocked": blocked, "X-Pokeweb-Rom-Action": hint,
    } }));
    const source = await openLocalRomFile("test.nds");
    expect(rejectUnsupportedRom(source)).toBe(action !== "allow");
    expect(cancel).toHaveBeenCalledTimes(action === "allow" ? 0 : 1);
    expect(alert.mock.calls).toEqual(action === "alert" ? [["lmao no"]] : []);
    expect(link.click).toHaveBeenCalledTimes(action === "redirect" ? 1 : 0);
    if (action === "redirect") expect(link).toMatchObject({ href: destination });
  });
});
