import { describe, expect, it } from "vitest";
import { writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { fieldMapLimits } from "../pokeweb/fieldMapConfig";
import { prepareGen5MapExport } from "../pokeweb/gen5MapExport";
import { mapBudgets } from "../pokeweb/mapBudget";
import { decodeFaces, encodeFaceCommands } from "../pokeweb/mapBrushGeometry";
import { packCommands, packGrassCommands, readCommands } from "../pokeweb/mapDisplayList";
import { invalidWarpLinks } from "../pokeweb/warpLinks";
import { renderMapBudget } from "../ui/mapBudget";
import { gen5ImportProject } from "./fixtures/gen5MapImport";

function config(capacity: number) {
  const data = new Uint8Array(29 * 72);
  [0x200000, 0x400000, 0x20002, 1, 8, 0x10001, 1].forEach((value, i) => writeU32(data, i * 4, value));
  [0x800000, 0x800000, 0x30002, 0, 8].forEach((value, i) => writeU32(data, 72 + i * 4, value));
  for (let i = 0; i < 29; i++) writeU32(data, i * 72 + 52, capacity + i * 4);
  return data;
}

describe("Gen 5 map export", () => {
  it("reads patched capacities and declines to guess on unknown or ambiguous builds", () => {
    expect(fieldMapLimits(config(130000), 29)[16]).toBe(130064);
    expect(fieldMapLimits(new Uint8Array(2000), 21)).toEqual([]);
    const two = new Uint8Array(72 * 58);
    two.set(config(110600)); two.set(config(120000), 72 * 29);
    expect(fieldMapLimits(two, 29)).toEqual([]);
  });

  it("selects the strictest applicable header, including parent and seasonal replacements", () => {
    const matrix = Uint8Array.of(1,0,0,0,2,0,1,0, 8,0,0,0,9,0,0,0, 2,0,0,0,3,0,0,0);
    const seasons = Uint8Array.of(0,0,0,0,8,0,10,0,8,0,8,0,0,0,255,255);
    const base = { matrix: 0, events: 1, parent: 2, resource: 0 };
    const budgets = mapBudgets([{ ...base, zone: 2 }, { ...base, zone: 3 }, { ...base, zone: 4, resource: 1 }],
      [110600, 86020], [matrix], seasons);
    expect(budgets.get(8)).toEqual({ zone: 4, limit: 86020 });
    expect(budgets.get(10)).toEqual(budgets.get(8));
    expect(budgets.get(9)).toEqual({ zone: 3, limit: 110600 });
  });

  it("rejects a container one byte over the selected budget, accepts equality", () => {
    const rom = new NintendoDSRom(gen5ImportProject().originalRomBytes!);
    const table = new Uint8Array(32);
    writeU32(table, 0, 36); writeU32(table, 24, 3000); writeU32(table, 8, 29 * 72);
    const narc = (data: Uint8Array) => { const n = new NARC(); n.files = [data]; return n.save(); };
    const files = new Map([
      [rom.fileId("a/0/1/2"), narc(new Uint8Array(48))],
      [rom.fileId("a/0/0/9"), narc(Uint8Array.of(0,0,0,0,1,0,1,0,0,0,0,0))],
      [rom.fileId("a/0/0/8"), narc(new Uint8Array(40001))],
      [3000, config(40000)],
    ]);
    expect(() => prepareGen5MapExport("BW2", rom, files, table)).toThrow(/Map 0 .*40001 \/ 40000/);
    files.set(3000, config(40001));
    expect(() => prepareGen5MapExport("BW2", rom, files, table)).not.toThrow();
  });

  it("displays the tightest container first, deduplicates cells and shows unknown limits", () => {
    const files = [new Uint8Array(1000), new Uint8Array(901), new Uint8Array(40)];
    const a = { chunkId: 0, budget: { limit: 1100, zone: 0 } };
    const html = renderMapBudget([a, a, { chunkId: 1, budget: { limit: 900, zone: 1 } }, { chunkId: 2 }], files, "");
    const summary = html.split("</summary>")[0];
    expect(summary).toContain("Map 1");
    expect(summary).toContain("a/0/0/8/1");
    for (const id of [0, 1, 2]) expect(html).toContain(`a/0/0/8/8_${id}.bin`);
    expect(summary).toContain('class="-over">Container 901 / 900 B');
    expect(summary).toContain("polygons");
    expect(summary).toContain("vertices");
    expect(html).toContain("1 B over");
    expect(html.match(/Map 0 ·/g)).toHaveLength(1);
    expect(html).toContain("100 B free");
    expect(html).toContain("limit unknown");
  });

  it("preserves attributes and exact coordinates for each independently removable primitive", () => {
    const faces = [[[-32768, 0, 32704], [3, -2, 32704], [-23, -2, 1], [-23, -33, 5]]].map(face =>
      face.map(([x, y, z]) => ({ position: [x, y, z] as const, normal: 0x12345, texcoord: 7 })));
    const run = encodeFaceCommands(faces, 4096, "test");
    const tag = { op: 0x22, params: [0x7e000123] };
    const commands = [tag, ...run, tag, ...run];
    const old = packCommands(commands), packed = packGrassCommands(commands);
    expect(packed.length).toBeLessThan(old.length);
    expect(decodeFaces(packed, 4096)).toEqual(decodeFaces(old, 4096));
    const read = readCommands(packed, "invalid");
    expect(read.filter(c => c.params[0] === tag.params[0])).toHaveLength(2);
    expect(packGrassCommands(read)).toEqual(packed);
  });

  it("accepts one-way and special warps and reports invalid zero-based targets", () => {
    const file = new Uint8Array(8 + 4 * 20);
    file[6] = 4;
    writeU16(file, 8, 1);
    writeU16(file, 28, 1); writeU16(file, 30, 1);
    writeU16(file, 48, 30);
    file.fill(255, 68, 72);
    const target = new Uint8Array(28);
    target[6] = 1; target.fill(255, 8, 12);
    expect(invalidWarpLinks([{ zone: 0, events: 0 }, { zone: 1, events: 1 }], [file, target])).toEqual([
      "Zone 0, warp 1 → Zone 1 has no warp 1. Choose 0.",
      "Zone 0, warp 2 → Zone 30 is missing.",
    ]);
  });
});
