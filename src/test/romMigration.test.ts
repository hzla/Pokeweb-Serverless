import { describe, expect, it } from "vitest";
import { writeU32 } from "../nds/binary";
import { addFilePath } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { exportRomMigration, planRomMigration } from "../pokeweb/romMigration";
import { ADDED_TRAINERS_PATH } from "../pokeweb/trainerAppendMetadata";

function archive(...values: number[]): Uint8Array {
  const narc = new NARC();
  narc.files = values.map((value) => Uint8Array.of(value));
  return narc.save();
}

function image(code: string, files: Record<string, Uint8Array>) {
  const rom = new NintendoDSRom(new Uint8Array(0x200));
  rom.data.set(new TextEncoder().encode(code), 12);
  rom.arm9RamAddress = 0x02004000;
  writeU32(rom.data, 0x28, rom.arm9RamAddress);
  rom.arm9 = new Uint8Array(32);
  rom.arm7 = new Uint8Array(4);
  for (const [path, bytes] of Object.entries(files)) {
    rom.filenames = addFilePath(rom.filenames, path, rom.files.length);
    rom.files.push(bytes);
  }
  return { name: `${code}.nds`, bytes: rom.save({ filenames: rom.filenames }) };
}

describe("Game Migration", () => {
  it.each([["IRBO", "IRAO"], ["IREO", "IRDO"]])("transfers %s changes to %s by path and member ID", async (from, to) => {
    const archivePath = "a/0/1/6";
    const baseline = image(from, { [archivePath]: archive(1, 2, 3) });
    const edited = image(from, { [archivePath]: archive(1, 8, 3), "patches/External.dll": Uint8Array.of(1) });
    const target = image(to, { "a/0/1/5": Uint8Array.of(6), [archivePath]: archive(4, 2, 3) });
    const plan = planRomMigration({ edited, baseline, target });
    expect(plan.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: archivePath, status: "ready" }),
      expect.objectContaining({ path: "patches/External.dll", status: "review" }),
    ]));
    const rom = new NintendoDSRom((await exportRomMigration(plan)).bytes);
    expect(rom.idCode).toBe(to);
    expect(new NARC(rom.getFileByName(archivePath)).files.map((member) => member[0])).toEqual([4, 8, 3]);
    expect(rom.filenames.idOf("patches/External.dll")).toBeUndefined();
  });

  it("retains both trainer archives when one has overlapping edits", () => {
    const data = "a/0/9/1", parties = "a/0/9/2";
    const baseline = image("IREO", { [data]: archive(1, 2), [parties]: archive(3, 4) });
    const edited = image("IREO", { [data]: archive(5, 2), [parties]: archive(6, 4) });
    const target = image("IRDO", { [data]: archive(7, 2), [parties]: archive(3, 4) });
    const plan = planRomMigration({ edited, baseline, target });
    expect(plan.files.size).toBe(0);
    expect(plan.rows.filter((row) => row.status === "review").map((row) => row.path)).toEqual([data, parties]);
  });

  it("keeps added trainers together with their editor metadata", () => {
    const data = "a/0/9/1", parties = "a/0/9/2";
    const vanillaFiles = { [data]: archive(1), [parties]: archive(3) };
    const baseline = image("IREO", vanillaFiles);
    const edited = image("IREO", { [data]: archive(1, 2), [parties]: archive(3, 4), [ADDED_TRAINERS_PATH]: Uint8Array.of(1) });
    const target = image("IRDO", { ...vanillaFiles, [ADDED_TRAINERS_PATH]: Uint8Array.of(2) });
    const plan = planRomMigration({ edited, baseline, target });
    expect(plan.files.size).toBe(0);
    expect(plan.rows.filter((row) => row.status === "review").map((row) => row.path)).toEqual([data, parties, ADDED_TRAINERS_PATH]);
  });

  it("checks the source identity and keeps BW and BW2 migrations separate", () => {
    const black = image("IRBO", {}), white = image("IRAO", {}), white2 = image("IRDO", {});
    expect(() => planRomMigration({ edited: black, baseline: white, target: white })).toThrow("same game, region, and revision");
    expect(() => planRomMigration({ edited: black, baseline: black, target: white2 })).toThrow("same game pair");
  });
});
