import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU32 } from "../nds/binary";
import type { ProjectState } from "../pokeweb/projectStore";
import { getSeasonPolicyStatus, LOCKED_SEASONS, setSeasonPolicy } from "../pokeweb/seasonPolicyModel";

const retailBw1 = "08b584b000a810f02aee0198411e032008400006000e04b008bd0000";
const retailBw2 = "08b584b000a80ff06bf90198411e032008400006000e04b008bd0000";
const roms = [
  ["IRBO", 0x2a888, retailBw1],
  ["IRAO", 0x2a8a0, retailBw1],
  ["IREO", 0x30f6c, retailBw2],
  ["IRDO", 0x30f98, retailBw2],
] as const;

function makeProject(idCode: string, offset: number, original: string): ProjectState {
  const arm9 = new Uint8Array(offset + 32);
  arm9.fill(0x13);
  arm9.set(Buffer.from(original, "hex"), offset);
  const originalRomBytes = new Uint8Array(0x200);
  originalRomBytes.set(new TextEncoder().encode(idCode), 0x0c);
  writeU32(originalRomBytes, 0x28, 0x02004000);
  return {
    arm9,
    originalRomBytes,
    romInfo: { idCode },
    session: { romName: "Season test", baseVersion: "W2" },
  } as unknown as ProjectState;
}

describe("Season policy", () => {
  it.each(roms)("%s switches policies and restores only its season routine", (idCode, offset, original) => {
    const project = makeProject(idCode, offset, original);
    // No complete ROM or module filesystem is needed for the byte-level fixture.
    project.originalRomBytes = undefined;
    const retail = project.arm9;
    expect(getSeasonPolicyStatus(project).policy).toBe("original");
    expect(setSeasonPolicy(project, "original")).toBe(false);
    expect(setSeasonPolicy(project, "real-world")).toBe(true);
    expect(project.arm9Dirty).toBe(true);
    expect(getSeasonPolicyStatus(project).policy).toBe("real-world");
    const packed = readU32(project.arm9, offset + 24);
    const mapped = Array.from({ length: 12 }, (_, index) => (packed << ((index + 1) * 2)) >>> 30);
    expect(mapped).toEqual([3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3]);

    LOCKED_SEASONS.forEach((season, index) => {
      expect(setSeasonPolicy(project, season)).toBe(true);
      expect(getSeasonPolicyStatus(project).policy).toBe(season);
      expect(readU16(project.arm9, offset)).toBe(0x2000 + index);
      expect(readU16(project.arm9, offset + 2)).toBe(0x4770);
      expect(setSeasonPolicy(project, season)).toBe(false);
    });

    expect(setSeasonPolicy(project, "original")).toBe(true);
    expect(project.arm9).toEqual(retail);
  });

  it("rejects unsupported revisions and unrecognized bytes before writing", () => {
    const project = makeProject(...roms[0]);
    project.originalRomBytes![0x1e] = 1;
    expect(getSeasonPolicyStatus(project).supported).toBe(false);
    expect(() => setSeasonPolicy(project, "Winter")).toThrow("US revision-0");
    project.originalRomBytes = undefined;
    project.arm9[roms[0][1] + 24] ^= 1;
    expect(getSeasonPolicyStatus(project).policy).toBeUndefined();
    expect(() => setSeasonPolicy(project, "Winter")).toThrow("unrecognized layout");
    expect(project.arm9Dirty).toBeUndefined();
  });

  it("rejects a conflicting season module and allows restoring the original routine", () => {
    const project = makeProject(...roms[3]);
    project.originalRomBytes = undefined;
    setSeasonPolicy(project, "Summer");
    project.fileSystem = { replacements: {}, additions: { "patches/ToggleableSeasons-v7.dll": new Uint8Array() } };
    expect(() => setSeasonPolicy(project, "Winter")).toThrow("ToggleableSeasons-v7.dll");
    expect(setSeasonPolicy(project, "original")).toBe(true);
  });
});
