import { deepStrictEqual } from "node:assert";
import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { readEnglishLauncherTitle } from "../nds/bannerTitle";
import { planDsiDigest, readDsiDigestSource, writeDsiDigest } from "../nds/dsiDigest";
import { Folder, saveFnt } from "../nds/fnt";
import { NintendoDSRom, crc16 } from "../nds/rom";
import type { DsiExportWarning } from "../nds/dsiWarning";
import { repairDsiRom, dsiRepairedRomFilename } from "../pokeweb/dsiRomRepairModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import type { ProjectState } from "../pokeweb/projectStore";
import { renderDsiRomRepairCard } from "../ui/dsiRomRepair";
import { bytes, fixtureDigest, makeTwlRom, verifyAllDigests } from "./fixtures/dsiRom";

const games = [["IRBO", "Black"], ["IRAO", "White"], ["IREO", "Black 2"], ["IRDO", "White 2"]] as const;

describe("launcher title exports", () => {
  const title = "Pokémon\nBlack 2 Silly Edition\nTest";

  function bannerRom(): Uint8Array {
    const source = makeRetailLayoutFixture();
    const bannerAt = 0x11400, banner = bytes(0x23c0);
    writeU16(banner, 0, 0x103);
    writeU16(banner, 8, crc16(banner.subarray(0x1240)));
    source.set(banner, bannerAt);
    writeU32(source, 0x68, bannerAt);
    writeU32(source, 0x208, banner.length);
    return source;
  }

  it.each([false, true])("writes the banner in the retail slot and rebuilds its integrity data (Frost: %s)", async (frostCompatibility) => {
    const source = bannerRom(), project = makeProject(source);
    const baseline = await exportModifiedRom(project, { frostCompatibility });
    project.session.launcherTitle = title;
    const output = await exportModifiedRom(project, { frostCompatibility });
    const at = readU32(output, 0x68), banner = new NintendoDSRom(output).banner;
    expect(at).toBe(readU32(source, 0x68));
    expect(readEnglishLauncherTitle(output)).toBe(title);
    for (const [crcOffset, end] of [[2, 0x840], [4, 0x940], [6, 0xa40], [8, 0x23c0]]) {
      expect(readU16(banner, crcOffset)).toBe(crc16(banner.subarray(crcOffset === 8 ? 0x1240 : 0x20, end)));
    }
    deepStrictEqual(banner.subarray(0x20, 0x340), source.subarray(at + 0x20, at + 0x340));
    deepStrictEqual(banner.subarray(0x440), source.subarray(at + 0x440, at + banner.length));
    deepStrictEqual(output.subarray(0, 0x160), baseline.subarray(0, 0x160));
    deepStrictEqual(output.subarray(0x33c, 0x350), fixtureDigest(banner));
    deepStrictEqual(output.subarray(0x80000), baseline.subarray(0x80000));
    verifyAllDigests(output);
  });

  it("renames while restoring DSi data to a stripped ROM", async () => {
    const donor = bannerRom(), stripped = new NintendoDSRom(donor).save({ stripDsi: true });
    const { bytes: output } = await repairDsiRom(stripped, donor, undefined, { launcherTitle: title });
    expect(readEnglishLauncherTitle(output)).toBe(title);
    deepStrictEqual(output.subarray(0x33c, 0x350), fixtureDigest(new NintendoDSRom(output).banner));
    verifyAllDigests(output);
  });

  it("writes a DS title and rejects inputs that would overrun the title field", () => {
    const source = new NintendoDSRom(bannerRom());
    const plain = new NintendoDSRom(source.save({ stripDsi: true }));
    expect(readEnglishLauncherTitle(plain.save({ launcherTitle: title }))).toBe(title);
    expect(() => plain.save({ launcherTitle: "😺".repeat(64) })).toThrow(/127/);
    expect(() => plain.save({ launcherTitle: "1\n2\n3\n4" })).toThrow(/three lines/);
  });
});

describe("retail-layout data exports", () => {
  it.each([false, true])("preserves early overlays and ARM7 (Frost export: %s)", async (frostCompatibility) => {
    const source = makeRetailLayoutFixture();
    const project = makeProject(source);
    const before = source.slice();
    const sameSize = bytes(0x100).reverse();
    project.fileSystem = { replacements: { 344: sameSize } };
    const sameSizeExport = await exportModifiedRom(project, { frostCompatibility });
    expect(readU16(sameSizeExport, 0x15e)).toBe(readU16(source, 0x15e));
    expect(readU32(sameSizeExport, 0x10400 + 344 * 8)).toBe(0x11000);
    deepStrictEqual(new NintendoDSRom(sameSizeExport).getFileByName("file.bin"), sameSize);
    verifyAllDigests(sameSizeExport);

    const grown = bytes(0x82000);
    project.fileSystem.replacements = { 344: grown };
    const output = await exportModifiedRom(project, { frostCompatibility });
    expect(readU32(output, 0x10400 + 344 * 8)).toBe(0x14000);
    expect(readU32(output, 0x1c0)).toBeGreaterThan(readU32(source, 0x1c0));
    for (const rom of [output, (await repairDsiRom(output, source)).bytes]) {
      for (const offset of [0x20, 0x30, 0x40, 0x48, 0x50]) expect(readU32(rom, offset)).toBe(readU32(source, offset));
      deepStrictEqual(rom.subarray(0x4000, 0x10400 + 344 * 8), source.subarray(0x4000, 0x10400 + 344 * 8));
      deepStrictEqual(new NintendoDSRom(rom).getFileByName("file.bin"), grown);
      verifyAllDigests(rom);
    }
    deepStrictEqual(source, before);
  });

  it("keeps the retail layout when exporting and repairing a stripped source", async () => {
    const donor = makeRetailLayoutFixture();
    const stripped = donor.slice(0, 0x14000);
    stripped.fill(0, 0x1c0, 0x230);
    stripped[0x1c] &= ~6;
    const project = makeProject(stripped);
    const edited = bytes(0x200);
    project.fileSystem = { replacements: { 344: edited } };
    const output = await exportModifiedRom(project, { frostCompatibility: true });
    const repaired = (await repairDsiRom(output, donor)).bytes;
    for (const bytes of [output, repaired]) {
      const rom = new NintendoDSRom(bytes);
      expect(rom.hasRetailOverlayLayout()).toBe(true);
      expect(readU32(bytes, 0x10400 + 11 * 8)).toBe(0x82c0);
      deepStrictEqual(rom.getFileByName("file.bin"), edited);
    }
    verifyAllDigests(repaired);
  });

  it("uses the regular rebuild if an executable overlay is replaced", () => {
    const source = makeRetailLayoutFixture();
    const rom = new NintendoDSRom(source, { fileData: "view" });
    const image = bytes(0x40).reverse();
    const output = rom.save({ preserveDataLayout: true, files: new Map([[11, image]]) });
    const rebuilt = new NintendoDSRom(output);
    expect(rebuilt.hasRetailOverlayLayout()).toBe(false);
    deepStrictEqual(rebuilt.files[11], image);
    verifyAllDigests(output);
  });
});

it.each(["IREO", "IRDO"])("keeps fitting %s overlay offsets through PMC export and DSi repair", async (code) => {
  const donor = makeRetailLayoutFixture(code);
  const stripped = donor.slice(0, 0x14000);
  stripped.fill(0, 0x1c0, 0x230);
  stripped[0x1c] &= ~6;
  const project = makeProject(stripped);
  const overlayPath = "overlay/overlay_0344.bin";
  const pmc = new TextEncoder().encode("RPM0 fixture");
  project.codeInjection = { pmc: { overlayId: 344, overlayBaseAddress: 0x02100000, overlayPath } };
  project.fileSystem = { replacements: {}, additions: { [overlayPath]: pmc } };
  const arm9 = new Uint8Array(0x1440);
  arm9.set(project.arm9);
  project.arm9 = arm9;
  project.arm9Dirty = true;
  project.arm9Compressed = false;
  const exported = await exportModifiedRom(project);
  const repaired = (await repairDsiRom(exported, donor)).bytes;

  for (const output of [exported, repaired]) {
    const rom = new NintendoDSRom(output);
    const fatAt = readU32(output, 0x48);
    expect(readU32(output, 0x20)).toBe(0x4000);
    expect(readU32(output, 0x50)).toBe(0x5600);
    expect(readU32(output, fatAt + 11 * 8)).toBe(0x82c0);
    expect(readU32(output, fatAt)).toBeGreaterThan(0x82c0);
    expect(readU32(output, fatAt)).toBeLessThan(readU32(output, 0x30));
    deepStrictEqual(rom.arm9, arm9);
    deepStrictEqual(rom.files[0], bytes(0x40));
    deepStrictEqual(rom.getFileByName(overlayPath), pmc);
  }
  verifyAllDigests(repaired);
});

function makeRetailLayoutFixture(code = "IREO"): Uint8Array {
  const source = makeTwlRom(code), digest = readDsiDigestSource(source)!;
  digest.twlHashes = digest.twlHashes.slice();
  source[0x14] = 3;
  source.copyWithin(0x10000, 0x5000, 0x5100);
  const fnt = saveFnt(new Folder({ firstId: 344, files: ["file.bin"] }));
  source.set(fnt, 0x10200);
  for (const [field, value] of [[0x30, 0x10000], [0x40, 0x10200], [0x44, fnt.length],
    [0x48, 0x10400], [0x4c, 345 * 8], [0x50, 0x5000], [0x54, 344 * 32]]) writeU32(source, field, value);
  source.fill(0, 0x5000, 0x5000 + 344 * 32);
  for (let id = 0; id < 344; id += 1) {
    const row = 0x5000 + id * 32, start = 0x8000 + id * 0x40;
    writeU32(source, row, id);
    writeU32(source, row + 24, id);
    writeU32(source, 0x10400 + id * 8, start);
    writeU32(source, 0x10404 + id * 8, start + 0x40);
    source.set(bytes(0x40), start);
  }
  writeU32(source, 0x10400 + 344 * 8, 0x11000);
  writeU32(source, 0x10404 + 344 * 8, 0x11100);
  source.set(bytes(0x100), 0x11000);
  const layout = planDsiDigest(digest, 0x14000);
  writeDsiDigest(source, digest, layout, 0x80000);
  writeU32(source, 0x80, layout.end);
  writeU16(source, 0x15c, crc16(source.subarray(0xc0, 0x15c)));
  writeU16(source, 0x15e, crc16(source.subarray(0, 0x15e)));
  return source;
}

describe("damaged DSi exports", () => {
  it.each(games)("silently exports already-stripped %s ROMs and retains donor repair support", async (code) => {
    const donor = makeTwlRom(code), source = donor.slice(0, 0x80000);
    source.fill(0, 0x1c0, 0x208);
    writeU32(source, 0x210, 0);
    source.fill(0, 0x220, 0x230);
    source.fill(0, 0x328, 0x33c);
    source[0x1c] &= ~6;
    const before = source.slice(), warnings: DsiExportWarning[] = [];
    const project = makeProject(source);
    project.fileSystem = { replacements: { 0: bytes(0x1800) } };
    const out = await exportModifiedRom(project, { onWarning: warning => warnings.push(warning) });
    const rom = new NintendoDSRom(out);
    expect(warnings).toEqual([]);
    expect(out[0x12]).toBe(2);
    expect(out.subarray(0x1c0, 0x208).every(value => value === 0)).toBe(true);
    expect(readU32(out, 0x210)).toBe(0);
    expect(readU16(out, 0x92) * 0x80000).toBeGreaterThanOrEqual(readU32(out, 0x80));
    expect(readU16(out, 0x15e)).toBe(crc16(out.subarray(0, 0x15e)));
    deepStrictEqual(rom.files[0], bytes(0x1800));
    deepStrictEqual(source, before);
    expect(() => rom.save({ forDsi: true })).toThrow("original ROM");
    const repaired = await repairDsiRom(out, donor);
    deepStrictEqual(new NintendoDSRom(repaired.bytes).files[0], bytes(0x1800));
    verifyAllDigests(repaired.bytes);
  });

  it("still refuses truncated native DS files in an already-stripped ROM", () => {
    const source = makeTwlRom("IRBO");
    source.fill(0, 0x1c0, 0x208);
    writeU32(source, 0x210, 0);
    source.fill(0, 0x220, 0x230);
    writeU32(source, 0x5404, source.length + 1);
    expect(() => new NintendoDSRom(source).save({ allowDamagedDsi: true })).toThrow("DS file 0");
  });

  it.each(games)("allows a warned %s DS export while preserving edits and original inputs", async (code) => {
    const donor = makeTwlRom(code);
    // Reproduce the old exporter's packed-program/stale-table layout.
    const source = new NintendoDSRom(donor).save({ forDsi: false });
    const before = source.slice(), original = new NintendoDSRom(source);
    const warnings: DsiExportWarning[] = [];
    const project = makeProject(source);
    project.fileSystem = { replacements: { 0: bytes(0x1800) } };
    const out = await exportModifiedRom(project, { onWarning: (warning) => warnings.push(warning) });
    const parsed = new NintendoDSRom(out);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].code).toBe("previous-exporter-dsi");
    expect(warnings[0].message).toContain("previous version of the Pokeweb exporter");
    expect(warnings[0].message).toContain("DS mode");
    expect(out.subarray(0x1c0, 0x208).every((v) => v === 0)).toBe(true);
    expect(readU32(out, 0x210)).toBe(0);
    expect(readU32(out, 0x220)).toBe(0);
    deepStrictEqual(parsed.files[0], bytes(0x1800));
    deepStrictEqual(parsed.arm9, original.arm9);
    deepStrictEqual(parsed.arm7, original.arm7);
    deepStrictEqual(parsed.fntData, original.fntData);
    expect(parsed.save()).toEqual(out);
    expect(readU16(out, 0x92) * 0x80000).toBeGreaterThanOrEqual(readU32(out, 0x80));
    expect(readU16(out, 0x15e)).toBe(crc16(out.subarray(0, 0x15e)));
    deepStrictEqual(source, before);
    expect(project.originalRomBytes).toBe(source);
    const repaired = await repairDsiRom(out, donor);
    deepStrictEqual(new NintendoDSRom(repaired.bytes).files[0], bytes(0x1800));
    verifyAllDigests(repaired.bytes);
  });

  it.each([
    (source: Uint8Array) => writeU32(source, 0x200, 0),
    (source: Uint8Array) => writeU32(source, 0x1f8, source.length + 4),
    (source: Uint8Array) => { source[0x6400] ^= 1; },
    (source: Uint8Array) => writeU32(source, 0x220, 0x72000),
    (source: Uint8Array) => { source.fill(0, 0x1c0, 0x208); writeU32(source, 0x210, 0); },
  ])("permits unknown missing/damaged DSi data with a qualified warning", (corrupt) => {
    const source = makeTwlRom("IRDO"); corrupt(source);
    const warnings: DsiExportWarning[] = [];
    const out = new NintendoDSRom(source).save({ allowDamagedDsi: true, onWarning: (warning) => warnings.push(warning) });
    expect(warnings[0].code).toBe("damaged-dsi");
    expect(warnings[0].message).toContain("could have caused");
    deepStrictEqual(new NintendoDSRom(out).arm9, new NintendoDSRom(source).arm9);
    expect(() => new NintendoDSRom(out).save()).not.toThrow();
  });

  it("keeps forced DSi exports strict and refuses damaged native DS data", async () => {
    const source = makeTwlRom("IRDO"); writeU32(source, 0x200, 0);
    await expect(exportModifiedRom(makeProject(source), { forDsi: true })).rejects.toThrow("Cannot rebuild DSi");
    await expect(exportModifiedRom(makeProject(source), { allowDamagedDsi: false })).rejects.toThrow("Cannot rebuild DSi");
    writeU32(source, 0x5404, source.length + 1);
    expect(() => new NintendoDSRom(source).save({ allowDamagedDsi: true })).toThrow("DS file 0");
  });

  it("does not warn or downgrade intact DSi exports", async () => {
    const source = makeTwlRom("IRDO"), warnings: DsiExportWarning[] = [];
    const out = await exportModifiedRom(makeProject(source), { onWarning: (w) => warnings.push(w) });
    expect(warnings).toEqual([]);
    verifyAllDigests(out);
  });
});

describe("donor DSi repair", () => {
  it.each(games)("repairs truncated %s DSi programs while preserving all edited DS content", async (code, game) => {
    const donor = makeTwlRom(code), source = donor.slice(0, 0x83680);
    source[0x4050] ^= 1;
    source[0x5600] ^= 1;
    writeU32(source, 0x200, 0);
    const sourceBefore = source.slice(), donorBefore = donor.slice();
    const progress: string[] = [];
    const result = await repairDsiRom(source, donor, (message) => { progress.push(message); });
    const original = new NintendoDSRom(source), repaired = new NintendoDSRom(result.bytes);
    expect(result.game).toBe(game);
    for (const key of ["arm9", "arm7", "arm9OverlayTable", "arm7OverlayTable", "fntData", "banner"] as const) expect(repaired[key]).toEqual(original[key]);
    deepStrictEqual(repaired.files, original.files);
    const region = readU16(result.bytes, 0x92) * 0x80000;
    deepStrictEqual(result.bytes.subarray(region), donor.subarray(0x80000));
    expect(readU32(result.bytes, 0x220)).toBe(region + 0x3020);
    deepStrictEqual(result.bytes.subarray(0x300, 0x328), donor.subarray(0x300, 0x328));
    verifyAllDigests(result.bytes);
    expect(repaired.save()).toEqual(result.bytes);
    expect(progress).toHaveLength(6);
    deepStrictEqual(source, sourceBefore);
    deepStrictEqual(donor, donorBefore);
  });

  it.each(games)("restores stripped %s metadata and supports relocated digest configuration", async (code) => {
    const donor = makeTwlRom(code), source = donor.slice(0, 0x80000);
    source.copyWithin(0x4c00, 0x4900, 0x4940);
    source.fill(0, 0x4900, 0x4940);
    source.fill(0, 0x180, 0x1000);
    const result = await repairDsiRom(source, donor);
    deepStrictEqual(new NintendoDSRom(result.bytes).arm9, new NintendoDSRom(source).arm9);
    verifyAllDigests(result.bytes);
  });

  it.each(games)("repairs a compacted %s editing copy shorter than the donor's declared NTR span", async (code) => {
    const donor = makeTwlRom(code), stripped = donor.slice(0, 0x80000);
    stripped.fill(0, 0x1c0, 0x208);
    writeU32(stripped, 0x210, 0);
    stripped.fill(0, 0x220, 0x230);
    const source = new NintendoDSRom(stripped).save({ allowDamagedDsi: true });
    expect(source.length).toBeLessThan(readU32(donor, 0x1e0) + readU32(donor, 0x1e4));
    const before = source.slice(), donorBefore = donor.slice();
    const result = await repairDsiRom(source, donor);
    const repaired = new NintendoDSRom(result.bytes), native = new NintendoDSRom(source);
    deepStrictEqual(repaired.arm9, native.arm9);
    deepStrictEqual(repaired.arm7, native.arm7);
    deepStrictEqual(repaired.files, native.files);
    verifyAllDigests(result.bytes);
    expect(repaired.save()).toEqual(result.bytes);
    deepStrictEqual(source, before);
    deepStrictEqual(donor, donorBefore);
  });

  it.each(games)("preserves intact %s DSi data through ordinary export and reload", async (code) => {
    const source = makeTwlRom(code), before = source.slice(), warnings: DsiExportWarning[] = [];
    const out = await exportModifiedRom(makeProject(source), { onWarning: (warning) => warnings.push(warning) });
    expect(warnings).toEqual([]);
    verifyAllDigests(out);
    expect(new NintendoDSRom(out).save()).toEqual(out);
    deepStrictEqual(source, before);
  });

  it.each(games)("requires a matching %s donor rather than another game or revision", async (code, game) => {
    const source = makeTwlRom(code), before = source.slice();
    for (const [other] of games.filter(([other]) => other !== code)) {
      const donor = makeTwlRom(other), donorBefore = donor.slice();
      await expect(repairDsiRom(source, donor)).rejects.toThrow(`clean ${game} ROM`);
      deepStrictEqual(donor, donorBefore);
    }
    const revision = source.slice(); revision[0x1e] ^= 1;
    await expect(repairDsiRom(source, revision)).rejects.toThrow("revision");
    deepStrictEqual(source, before);
  });

  it.each(["IRBJ", "IRAJ", "IPKE"])("rejects unsupported %s inputs without changing them", async (code) => {
    const source = makeTwlRom(code), before = source.slice();
    await expect(repairDsiRom(source, source)).rejects.toThrow("supports English");
    deepStrictEqual(source, before);
  });

  it("recovers absent mapping represented by 0/1 placeholders in stripped ROMs", async () => {
    const donor = makeTwlRom("IRDO"), source = donor.slice(0, 0x80000);
    source.fill(0, 0x180, 0x1000);
    source.fill(1, 0x188, 0x1c0);
    const result = await repairDsiRom(source, donor);
    deepStrictEqual(result.bytes.subarray(0x180, 0x1c0), donor.subarray(0x180, 0x1c0));
    verifyAllDigests(result.bytes);
  });

  it.each([
    ["wrong game", (s: Uint8Array) => { s.set(new TextEncoder().encode("IREO"), 12); }, "match"],
    ["wrong revision", (s: Uint8Array) => { s[0x1e] ^= 1; }, "revision"],
    ["different mapping", (s: Uint8Array) => { s[0x180] ^= 1; }, "mapping"],
    ["different program addresses", (s: Uint8Array) => writeU32(s, 0x28, 0x02008000), "addresses"],
    ["different header layout", (s: Uint8Array) => writeU32(s, 0x84, 0x200), "header layout"],
    ["missing key", (s: Uint8Array) => { s.fill(0, 0x4900, 0x4940); }, "digest configuration"],
    ["truncated ARM9", (s: Uint8Array) => writeU32(s, 0x2c, s.length), "ARM9 program"],
    ["truncated native file", (s: Uint8Array) => writeU32(s, 0x5404, s.length + 1), "DS file 0"],
    ["malformed FAT", (s: Uint8Array) => writeU32(s, 0x4c, 7), "invalid size"],
  ] as const)("rejects %s without modifying either input", async (_name, corrupt, message) => {
    const source = makeTwlRom("IRDO"), donor = source.slice(); corrupt(source);
    const before = source.slice(), donorBefore = donor.slice();
    await expect(repairDsiRom(source, donor)).rejects.toThrow(message);
    deepStrictEqual(source, before);
    deepStrictEqual(donor, donorBefore);
  });

  it.each([
    (s: Uint8Array) => { s[0x6400] ^= 1; },
    (s: Uint8Array) => writeU32(s, 0x1f8, s.length + 4),
    (s: Uint8Array) => { s.fill(0, 0x1e0, 0x208); },
    (s: Uint8Array) => writeU32(s, 0x1cc, 0),
    (s: Uint8Array) => writeU32(s, 0x220, 0x1000),
  ])("rejects damaged or incomplete donor DSi data", async (corrupt) => {
    const source = makeTwlRom("IRDO"), donor = source.slice(); corrupt(donor);
    await expect(repairDsiRom(source, donor)).rejects.toThrow(/donor/i);
  });

  it("uses distinct download filenames and provides a separate local two-ROM homepage form", () => {
    expect(dsiRepairedRomFilename("my-hack.NDS")).toBe("my-hack-dsi-repaired.nds");
    const card = renderDsiRomRepairCard();
    expect(card).toContain("DSi ROM Repair");
    expect(card).toContain("Edited or damaged ROM to repair");
    expect(card).toContain("Matching clean donor ROM");
    expect(card).toContain('id="dsi-repair-launcher-title"');
    expect(card).toContain('id="dsi-repair-ap-fix" type="checkbox"');
    expect(card.match(/type="file"/gu)).toHaveLength(2);
    expect(card).toContain('id="dsi-repair-download" type="button" disabled');
    expect(card).toContain('role="status"');
  });
});

function makeProject(source: Uint8Array): ProjectState {
  const rom = new NintendoDSRom(source);
  return {
    originalRomBytes: source,
    session: { romName: "fixture", baseVersion: rom.idCode === "IRDO" ? "W2" : rom.idCode === "IREO" ? "B2" : rom.idCode === "IRAO" ? "W" : "B", baseRom: ["IRBO", "IRAO"].includes(rom.idCode) ? "BW" : "BW2", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: rom.name, idCode: rom.idCode, fileName: "fixture.nds", size: source.length },
    arm9: rom.arm9, overlays: {}, narcs: {}, texts: { banks: {} }, formats: {}, trpokInfo: [],
  };
}
