import { describe, expect, it } from "vitest";
import { readU16, writeU16, writeU32 } from "../nds/binary";
import type { BaseRom, BaseVersion, Generation, NarcName } from "../pokeweb/constants";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import { getTmEntries, getTmNames, isTmTableEditable, parseTms, syncAllTmIcons, updateTmMove } from "../pokeweb/tmModel";
import type { NarcStore, ProjectState } from "../pokeweb/projectStore";

describe("tmModel", () => {
  it("parses the Gen V ARM9 TM/HM table in legacy display order", () => {
    const project = makeProject();
    project.tms = parseTms(project);

    const entries = getTmEntries(project);
    expect(project.tms.raw.tm_1).toBe(1);
    expect(project.tms.raw.hm_1).toBe(2);
    expect(project.tms.raw.tm_95).toBe(3);
    expect(entries[0]).toMatchObject({ kind: "hm", number: 1, moveName: "Vine Whip", moveId: 2 });
    expect(entries[6]).toMatchObject({ kind: "tm", number: 1, moveName: "Tackle", moveId: 1 });
  });

  it("locates the TM table from the vanilla HM anchor when the version offset points at TM23", () => {
    const tmValues = Array.from({ length: 101 }, () => 1);
    tmValues[0] = 468;
    tmValues[22] = 479;
    [15, 19, 57, 70, 127, 291].forEach((moveId, index) => {
      tmValues[92 + index] = moveId;
    });
    tmValues[100] = 555;

    const moveNames = Array.from({ length: 560 }, (_, index) => `Move ${index}`);
    moveNames[468] = "Hone Claws";
    moveNames[479] = "Smack Down";

    const project = makeProject({ tmOffset: B2_TM_TABLE_OFFSET, tmValues, moveNames });
    project.tms = parseTms(project);

    expect(readU16(project.arm9, W2_TM_TABLE_OFFSET)).toBe(479);
    expect(project.tms.offset).toBe(B2_TM_TABLE_OFFSET);
    expect(project.tms.raw.tm_1).toBe(468);
    expect(project.tms.readable.tm_1).toBe("Hone Claws");
  });

  it("uses agreeing native pointers to find a relocated table with custom HMs", () => {
    const project = makeProject({ tmOffset: 0x4000, tmValues: Array.from({ length: 101 }, () => 2) });
    const literal = 0x1800;
    const pointer = 0x02004000 + 0x4000;
    project.arm9.set([0x02, 0x48, 0x61, 0x00, 0x40, 0x5a, 0x10, 0xbd, 0x6a, 0x02, 0x00, 0x00], literal - 12);
    writeU32(project.arm9, literal, pointer);
    project.arm9.set([0x08, 0x4a, 0x00, 0x23, 0x59, 0x00, 0x51, 0x18], literal + 4);
    project.arm9.set([0x59, 0x1c, 0x09, 0x06, 0x0b, 0x0e, 0x06, 0x2b, 0xf2, 0xd3, 0x00, 0x20, 0x70, 0x47, 0xc0, 0x46], literal + 0x28 - 16);
    writeU32(project.arm9, literal + 0x28, pointer);

    updateTmMove(project, "tm_1", "Flamethrower");
    expect(readU16(project.arm9, 0x4000)).toBe(3);
    expect(readU16(project.arm9, W2_TM_TABLE_OFFSET)).toBe(0);
  });

  it("refuses to write at the retail offset when the TM table is unverified", () => {
    const project = makeProject({ tmValues: Array.from({ length: 101 }, () => 1) });
    const before = project.arm9.slice();
    expect(isTmTableEditable(project)).toBe(false);
    expect(() => updateTmMove(project, "tm_1", "Flamethrower")).toThrow(/unverified/u);
    expect(() => syncAllTmIcons(project)).toThrow(/unverified/u);
    expect(project.arm9.every((byte, index) => byte === before[index])).toBe(true);
  });

  it("parses Gen 4 ARM9 TM/HM tables with eight HMs", () => {
    const tmValues = Array.from({ length: 100 }, () => 1);
    tmValues[0] = 264;
    [15, 19, 57, 70, 432, 249, 127, 431].forEach((moveId, index) => {
      tmValues[92 + index] = moveId;
    });

    const moveNames = Array.from({ length: 468 }, (_, index) => `Move ${index}`);
    moveNames[15] = "Cut";
    moveNames[19] = "Fly";
    moveNames[127] = "Waterfall";
    moveNames[264] = "Focus Punch";
    moveNames[431] = "Rock Climb";
    moveNames[432] = "Defog";

    const project = makeProject({ generation: "gen4", baseVersion: "Pt", baseRom: "Pt", tmOffset: PT_TM_TABLE_OFFSET, tmValues, moveNames });
    project.tms = parseTms(project);

    const entries = getTmEntries(project);
    const names = getTmNames(project);
    expect(project.tms.offset).toBe(PT_TM_TABLE_OFFSET);
    expect(project.tms.byteLength).toBe(200);
    expect(entries).toHaveLength(100);
    expect(entries[0]).toMatchObject({ kind: "hm", number: 1, moveName: "Cut" });
    expect(entries[7]).toMatchObject({ kind: "hm", number: 8, moveName: "Rock Climb" });
    expect(entries[8]).toMatchObject({ kind: "tm", number: 1, moveName: "Focus Punch" });
    expect(names.hmNames).toHaveLength(8);
    expect(names.tmNames).toHaveLength(92);
  });

  it("updates TM moves, syncs ARM9 bytes, and marks the TM table dirty", () => {
    const project = makeProject();
    project.tms = parseTms(project);

    const result = updateTmMove(project, "tm_1", "Flamethrower");

    expect(result.rawValue).toBe(3);
    expect(project.tms.raw.tm_1).toBe(3);
    expect(project.tms.readable.tm_1).toBe("Flamethrower");
    expect(project.tms.dirty).toBe(true);
    expect(project.arm9Dirty).toBe(true);
    expect(project.arm9[W2_TM_TABLE_OFFSET]).toBe(3);
    expect(project.arm9[W2_TM_TABLE_OFFSET + 1]).toBe(0);
    expect(readU16(project.arm9, itemGraphicsEntryOffset(328) + 2)).toBe(406);
    expect(() => updateTmMove(project, "tm_2", "Nope")).toThrow(/Unknown move/u);
  });

  it("syncs all TM icon palette indexes from the current TM move types", () => {
    const project = makeProject();
    project.tms = parseTms(project);
    writeU16(project.arm9, itemGraphicsEntryOffset(328) + 2, 402);
    writeU16(project.arm9, itemGraphicsEntryOffset(420) + 2, 402);

    const changed = syncAllTmIcons(project);

    expect(changed).toBe(2);
    expect(readU16(project.arm9, itemGraphicsEntryOffset(328) + 2)).toBe(402);
    expect(readU16(project.arm9, itemGraphicsEntryOffset(420) + 2)).toBe(405);
    expect(project.arm9Dirty).toBe(true);
  });
});

const ITEM_GRAPHICS_TABLE_OFFSET = 0x100;
const B2_TM_TABLE_OFFSET = 0x8cc84;
const W2_TM_TABLE_OFFSET = 0x8ccb0;
const PT_TM_TABLE_OFFSET = 0xf0bfc;

function makeProject(options: { generation?: Generation; baseVersion?: BaseVersion; baseRom?: BaseRom; tmOffset?: number; tmValues?: number[]; moveNames?: string[] } = {}): ProjectState {
  const baseRom = options.baseRom ?? "BW2";
  const formats = getNarcFormats(baseRom);
  const moves = packRows(formats.moves!, [
    {},
    { type: 0, category: 1, power: 40, accuracy: 100 },
    { type: 11, category: 1, power: 45, accuracy: 100 },
    { type: 9, category: 2, power: 95, accuracy: 100 },
  ]);
  const tmOffset = options.tmOffset ?? W2_TM_TABLE_OFFSET;
  const arm9 = new Uint8Array(Math.max(tmOffset + 204, W2_TM_TABLE_OFFSET + 204));
  writeItemGraphicsAnchor(arm9, ITEM_GRAPHICS_TABLE_OFFSET);
  for (const itemId of tmItemIds()) writeU16(arm9, itemGraphicsEntryOffset(itemId) + 2, 402);
  if (options.tmValues) {
    options.tmValues.forEach((moveId, index) => writeU16(arm9, tmOffset + index * 2, moveId));
  } else {
    writeU16(arm9, tmOffset, 1);
    writeU16(arm9, tmOffset + 92 * 2, 2);
    [19, 57, 70, 127, 291].forEach((moveId, index) => writeU16(arm9, tmOffset + (93 + index) * 2, moveId));
    writeU16(arm9, tmOffset + 100 * 2, 3);
  }

  return {
    session: {
      romName: "test",
      generation: options.generation,
      baseVersion: options.baseVersion ?? "W2",
      baseRom,
      fairy: false,
      fileIds: { moves: 1 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: arm9.length },
    arm9,
    overlays: {},
    narcs: {
      moves: makeStore("moves", moves, 4),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: { banks: { moves: options.moveNames ?? ["None", "Tackle", "Vine Whip", "Flamethrower"] } },
    formats,
    trpokInfo: [],
  };
}

function makeStore(name: NarcName, data: Uint8Array, count: number): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: count,
    rawFiles: splitRows(data, count),
    records: new Map(),
    dirty: new Set(),
  };
}

function packRows(format: FieldSpec[], rows: Array<Record<string, number>>): Uint8Array {
  const rowLength = format.reduce((sum, [size]) => sum + size, 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    for (const [size, field] of format) {
      writeInt(out, offset, size, row[field] ?? 0);
      offset += size;
    }
  });
  return out;
}

function splitRows(data: Uint8Array, count: number): Uint8Array[] {
  const size = Math.floor(data.length / count);
  return Array.from({ length: count }, (_, index) => data.slice(index * size, (index + 1) * size));
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}

function itemGraphicsEntryOffset(itemId: number): number {
  return ITEM_GRAPHICS_TABLE_OFFSET + itemId * 4;
}

function writeItemGraphicsAnchor(arm9: Uint8Array, offset: number): void {
  const rows: Array<readonly [number, number]> = [
    [0, 0],
    [2, 3],
    [4, 5],
    [6, 7],
    [8, 9],
    [10, 11],
    [12, 13],
    [14, 15],
    [16, 17],
    [18, 19],
    [20, 19],
    [21, 22],
    [23, 22],
  ];
  rows.forEach(([cgx, pal], index) => {
    writeU16(arm9, offset + index * 4, cgx);
    writeU16(arm9, offset + index * 4 + 2, pal);
  });
}

function tmItemIds(): number[] {
  return [
    ...Array.from({ length: 92 }, (_, index) => 328 + index),
    ...Array.from({ length: 6 }, (_, index) => 420 + index),
    ...Array.from({ length: 3 }, (_, index) => 618 + index),
  ];
}
