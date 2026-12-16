import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU32 } from "../nds/binary";
import { prepareBwTestMenuSkip } from "../pokeweb/bwTestMenuSkip";
import type { ProjectState } from "../pokeweb/projectStore";
import { makePaddedRom } from "./fixtures/projectRom";

describe("BW emulator menu skip", () => {
  it.each([
    ["B", "IRBO", 0x2ba18, 0x021bd8e8, 0x021bd824, 0x021bc3b9],
    ["W", "IRAO", 0x2ba30, 0x021bd93c, 0x021bd878, 0x021bc40d],
  ] as const)("guards the startup driver and Continue callbacks on %s", (baseVersion, idCode, at, logo, resume, init) => {
    const source = makePaddedRom(idCode);
    writeU32(source, 0x28, 0x02004000);
    const arm9 = new Uint8Array(at + 0x90);
    arm9.set([0x1d,0x48,0x1e,0x49,0x1e,0x4a,0x01,0xf0,0x56,0xec], at);
    writeU32(arm9, at + 0x78, 88);
    writeU32(arm9, at + 0x7c, logo);
    const table = new Uint8Array(32), menu = new Uint8Array(64);
    writeU32(table, 0, 88);
    writeU32(table, 4, resume - 16);
    writeU32(table, 8, menu.length);
    writeU32(table, 24, 7);
    [init, init + 0x2c, init + 0x78].forEach((fn, i) => writeU32(menu, 16 + i * 4, fn));
    const project = {
      session: { baseRom: "BW", baseVersion }, romInfo: { idCode }, arm9, narcs: {},
      patches: { arm9OverlayTable: table }, overlays: { 88: menu },
    } as unknown as ProjectState;
    for (const [bytes, offset] of [[source, 0x1e], [arm9, at], [arm9, at + 0x7c], [menu, 20]] as const) {
      bytes[offset] ^= 1;
      expect(prepareBwTestMenuSkip(project, source)).toBe(false);
      expect(project.arm9Dirty).toBeFalsy();
      bytes[offset] ^= 1;
    }
    expect(prepareBwTestMenuSkip(project, source)).toBe(true);
    expect(project.arm9Dirty).toBe(true);
    expect(readU16(project.arm9, at + 4)).toBe(0x2201);
    expect(readU32(project.arm9, at + 0x7c)).toBe(resume);
    expect(readU16(arm9, at + 4)).toBe(0x4a1e);
    expect(readU32(arm9, at + 0x7c)).toBe(logo);
  });
});
