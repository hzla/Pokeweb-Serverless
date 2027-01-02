import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readU16, writeU16, writeU32 } from "../nds/binary";
import { encodeSave, SAVE_FILE_SIZE, saveLayout } from "../pokeweb/itemSaveFormat";
import { sampleMaps } from "../pokeweb/sampleMaps";
import * as loader from "../pokeweb/loader";
import { kingdomAreas } from "../pokeweb/mushroomKingdom";
import { gen5HeightAt } from "../pokeweb/gen5MapHeightGeneration";
import { extractGameFreakContainer } from "../pokeweb/map3dModel";
import { buildSkyCastleTest, skyCastleStartSave } from "../pokeweb/skyCastleTest";
import { rawSaveBytesFromDesmumeDsv, toDesmumeDsv } from "../pokeweb/testBattle";
import { parseRpm } from "../pokeweb/rpm";

describe("Sky Castle", () => {
  const castle = sampleMaps.find(map => map.title === "Sky Castle")!;
  const bytes = readFileSync(new URL("../assets/sampleMaps/skyCastle.zip", import.meta.url));
  const sample = castle.unpack(new Uint8Array(bytes));
  it("decodes the animated exterior and both passages with no missing cells", () => {
    expect(sample.warnings).toEqual([]);
    expect(sample.chunks).toHaveLength(6);
    for (const view of castle.views) {
      for (const id of view.chunks) {
        const cell = sample.chunks.find(chunk => chunk.id === id)!;
        expect(cell.primitives.some(p => p.indices.length && p.material.texture)).toBe(true);
      }
    }
    const animated = sample.chunks.flatMap(cell => cell.primitives).filter(p => p.textureAnimation);
    expect(animated.some(p => p.textureAnimation!.sample(10).srt)).toBe(true);
    expect(animated.some(p => p.textureAnimation!.sample(10).texture)).toBe(true);
    expect(castle.views.map(view => view.name)).toEqual(["Island", "Garden", "Waterfall", "Root Gallery", "Grand Aqueduct", "Balcony"]);
  });
  it("isolates the gallery and keeps the distant mountains in the balcony view", () => {
    const cells = (name: string) => sample.chunks.filter(c => castle.views.find(v => v.name === name)!.chunks.includes(c.id));
    // The orbit camera expands the sky and cloud floor to three times their native size.
    const heights = (name: string) => cells(name).flatMap(c => c.primitives
      .filter(p => !["glow", "below"].includes(p.material.name))
      .flatMap(p => Array.from(p.indices, i => p.positions[3 * i + 1] / 16)));
    expect(Math.min(...heights("Island"))).toBeGreaterThan(-40);
    expect(Math.max(...heights("Root Gallery"))).toBe(-61);
    expect(Math.min(...heights("Root Gallery"))).toBeGreaterThan(-155);
    expect(Math.max(...heights("Grand Aqueduct"))).toBeLessThan(-155);
    expect(cells("Balcony").filter(c => c.primitives.some(p => p.material.name === "crag"))).toHaveLength(2);
    expect(cells("Root Gallery").some(c => c.primitives.some(p => p.material.name === "flight"))).toBe(true);
  });
  it("keeps the Root Gallery entrance open over the water", () => {
    const gallery = castle.views.find(view => view.name === "Root Gallery")!;
    const cell = sample.chunks.find(c => gallery.chunks.includes(c.id))!;
    // The lower landing is 103.1 tiles below the island. Only the coping
    // and short posts should rise above the water-side edge of the floor.
    const edge = cell.primitives.flatMap(p => Array.from(p.indices, i => {
      const x = (p.positions[3 * i] + cell.x) / 16, z = (p.positions[3 * i + 2] + cell.z) / 16;
      return { x, z, height: p.positions[3 * i + 1] / 16 + 103.1, name: p.material.name };
    })).filter(v => v.x >= 5 && v.x <= 7 && v.z >= -32 && v.z <= -27);
    expect(edge.some(v => v.name === "step" && v.height > 0.4)).toBe(true);
    expect(edge.every(v => v.height < 1.5)).toBe(true);
    expect(edge.some(v => v.name === "in82_mizu1" && v.height < 0)).toBe(true);
  });
  it("leaves the northwest outer ring clear above the paving", () => {
    const cell = sample.chunks.find(c => c.id === 1062)!;
    const occupied = cell.primitives.some(p => p.indices.some(i => {
      const x = (p.positions[3 * i] + cell.x) / 16, z = (p.positions[3 * i + 2] + cell.z) / 16;
      const radius = -(x + z) / Math.SQRT2, across = (x - z) / Math.SQRT2;
      return radius > 31 && radius < 34.1 && Math.abs(across) < 3 && p.positions[3 * i + 1] > -7 * 16;
    }));
    expect(occupied).toBe(false);
  });
  it("provides the native cells, matching standalone models and placement data without a ROM, save or audio", () => {
    expect(Object.keys(sample.files).sort()).toEqual([
      "1061.bin", "1062.bin", "1063.bin", "1064.bin", "SkyBridge.dll", "camera.bin", "collision.bin",
      "manifest.json", "models/1061.nsbmd", "models/1062.nsbmd", "models/1063.nsbmd", "models/1064.nsbmd",
      "patterns.bin", "rail.bin", "scroll.bta", "textures.btx",
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(sample.files["manifest.json"]));
    expect(manifest.maps.chunkIds).toEqual([1061, 1063, 1062, 1064]);
    for (const id of manifest.maps.chunkIds) {
      const model = extractGameFreakContainer(sample.files[id + ".bin"]).files[0];
      expect(Buffer.from(model).equals(sample.files["models/" + id + ".nsbmd"])).toBe(true);
    }
    for (const entrance of ["Root Gallery", "Grand Aqueduct"]) {
      const start = castle.views.find(v => v.name === entrance)!.start ?? castle.start;
      if (!("line" in start)) throw new Error("Missing rail start");
      expect(manifest.starts).toContainEqual({ entrance, line: start.line, front: start.front, side: start.side, facing: "up" });
    }
    expect(sample.files["camera.bin"]).toHaveLength(44);
    const runtime = parseRpm(sample.files["SkyBridge.dll"], { allowedMagics: ["DLXF"] });
    expect(runtime.relocations.map(r => r.target.address).sort()).toEqual([0x21d4d80, 0x21d4d84, 0x21d4dcc]);
  });
  it.each(["retail", "expanded"] as const)("sets both rail starts in both copies of a %s Bag save", format => {
    const layout = saveLayout("BW2", format);
    const blocks = layout.blocks.map(({ size }) => new Uint8Array(size));
    const location = blocks[28].subarray(0x38);
    writeU16(location, 4, 214);
    writeU32(location, 24, 0x1234);
    const encode = () => encodeSave(new Uint8Array(SAVE_FILE_SIZE), layout, blocks, blocks.map(() => 1), 1);
    const input = toDesmumeDsv(encode());
    const aqueduct = castle.views.find(view => view.name === "Grand Aqueduct")!.start!;
    for (const start of [castle.start, aqueduct]) {
      if (!("line" in start)) throw new Error("Missing rail start");
      const result = rawSaveBytesFromDesmumeDsv(skyCastleStartSave(input, start));
      writeU32(location, 12, 1);
      writeU32(location, 16, 0x02010000 | start.line);
      writeU32(location, 20, (start.front << 16) | start.side);
      writeU32(location, 24, 0);
      // A full re-encode checks both checksum tables and every unrelated block.
      expect(Buffer.from(result).equals(encode())).toBe(true);
    }
  });
  it("rejects an incompatible ROM before loading or patching it", async () => {
    const source = new Uint8Array(64);
    source.set(new TextEncoder().encode("IRDO"), 12);
    const before = source.slice();
    await expect(buildSkyCastleTest(source, sample.files, castle.start)).rejects.toThrow(/Black 2/);
    expect(source).toEqual(before);
  });
});

describe("Night City", () => {
  const city = sampleMaps.find(map => map.title === "Night City")!;
  const bytes = readFileSync(new URL("../assets/sampleMaps/nightCity.zip", import.meta.url));
  const { files, chunks, warnings } = city.unpack(new Uint8Array(bytes));
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));

  it("keeps the two station facades separate and matches each view to an open start tile", () => {
    expect(warnings).toEqual([]);
    expect(city.filename).toBe("Night-City.zip");
    expect(manifest.title).toBe(city.title);
    expect(manifest.starts.map((s: { view: string }) => s.view)).toEqual(city.views.map(v => v.name));
    for (const view of city.views) {
      const start = view.start ?? city.start;
      if (!("zoneId" in start)) throw new Error("Missing field start");
      const { zoneId, tileX, tileZ, height } = start;
      expect(manifest.starts).toContainEqual({ view: view.name, zoneId, tileX, tileZ, height, facing: "up" });
      const ids = zoneId === 385 ? [1067, 1068] : [1065, 1066];
      expect(view.chunks.filter(id => id >= 0)).toEqual(ids);
      for (const id of view.chunks) {
        const chunk = chunks.find(c => c.id === id)!;
        expect(chunk.primitives.length).toBeGreaterThan(0);
        expect(chunk.primitives.every(p => p.material.texture && p.indices.length)).toBe(true);
      }
      const cell = extractGameFreakContainer(files[ids[Math.floor(tileX / 32)] + ".bin"]);
      const tile = tileZ * 32 + tileX % 32;
      expect(cell.files[1][4 + tile * 8 + 6] & 1).toBe(0);
      expect(gen5HeightAt(cell.files[1], tile, 0.5, 0.5, "BW2") * 16).toBeCloseTo(height);
    }
  });

  it("loads both animation banks, the waterfall, the reflected ads and the truck's movement", () => {
    for (const id of [1065, 1066, 1067, 1068]) {
      const cell = chunks.find(c => c.id === id)!;
      const motion = cell.primitives.find(p => p.material.name === "petals")!.textureAnimation!;
      expect(motion.frameCount).toBe(id < 1067 ? 453 : 480);
      expect(motion.sample(15).srt!.transT).not.toBe(motion.sample(0).srt!.transT);
    }
    const canal = chunks.find(c => c.id === 1068)!.primitives;
    expect(canal.filter(p => p.material.name.startsWith("canalAd") && p.textureAnimation)).toHaveLength(12);
    expect(canal.find(p => p.material.name === "taki_shibu_1")?.textureAnimation?.sample(5).texture).toBeDefined();
    const truck = chunks.find(c => c.translation)!.translation!;
    expect(truck(0)[0]).toBeLessThan(truck(240)[0]);
    expect(truck(480)).toEqual(truck(0));
  });

  it("packages standalone models and reciprocal station warps without a ROM or save", () => {
    expect(Object.keys(files).some(path => /\.(nds|sav|dsv)$/iu.test(path))).toBe(false);
    for (const district of manifest.districts) {
      for (const id of district.chunkIds) {
        const model = extractGameFreakContainer(files[id + ".bin"]).files[0];
        expect(Buffer.from(model).equals(files["models/" + id + ".nsbmd"])).toBe(true);
      }
      const events = files[district.district + "/events.bin"];
      expect(events[6]).toBe(5);
      for (let i = 0; i < events[6]; i++) {
        const warp = 8 + 20 * events[4] + 36 * events[5] + 20 * i;
        expect(readU16(events, warp)).toBe(district.zone === 385 ? 376 : 385);
        expect(readU16(events, warp + 2)).toBe(i);
      }
    }
  });

  it.each([["IRDO", 0], ["IREO", 1]] as const)("rejects %s revision %i before importing it", async (code, revision) => {
    const source = new Uint8Array(64);
    source.set(new TextEncoder().encode(code), 12);
    source[30] = revision;
    await expect(city.build(source, files, city.start)).rejects.toThrow(/US Black 2 revision 0/);
  });
});

describe("Mushroom Kingdom", () => {
  const kingdom = sampleMaps.find(map => map.title === "Mushroom Kingdom")!;
  const bytes = readFileSync(new URL("../assets/sampleMaps/mushroomKingdom.zip", import.meta.url));
  const { files, chunks, warnings } = kingdom.unpack(new Uint8Array(bytes));
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));

  it("matches all eight preview views to walkable tiles at the right elevation", () => {
    expect(warnings).toEqual([]);
    expect(manifest.title).toBe(kingdom.title);
    expect(manifest.areas).toEqual(kingdomAreas);
    expect(kingdom.views).toHaveLength(8);
    for (const view of kingdom.views) {
      const start = view.start ?? kingdom.start;
      if (!("zoneId" in start)) throw new Error("Missing field start");
      const { zoneId, tileX, tileZ, height } = start;
      expect(manifest.starts).toContainEqual({ view: view.name, zoneId, tileX, tileZ, height, facing: "up" });
      const area = kingdomAreas.find(a => a.zone === zoneId)!;
      expect(view.chunks).toEqual(area.cells);
      const id = area.cells[Math.floor(tileZ / 32) * 3 + Math.floor(tileX / 32)];
      const cell = extractGameFreakContainer(files[id + ".bin"]);
      const tile = tileZ % 32 * 32 + tileX % 32;
      expect(cell.files[1][4 + tile * 8 + 6] & 1).toBe(0);
      expect(gen5HeightAt(cell.files[1], tile, 0.5, 0.5, "BW2") * 16).toBeCloseTo(height, 1);
    }
  });

  it("loads the terrain, animated props and field module without bundling a ROM, save or soundtrack", () => {
    expect(Object.keys(files).some(path => /\.(nds|sav|dsv|sdat|strm|mp3|wav)$/iu.test(path))).toBe(false);
    for (const id of kingdomAreas.flatMap(area => area.cells)) {
      const model = extractGameFreakContainer(files[id + ".bin"]).files[0];
      expect(Buffer.from(model).equals(files["models/" + id + ".nsbmd"])).toBe(true);
      expect(chunks.find(c => c.id === id)?.primitives.length).toBeGreaterThan(0);
    }
    const primitives = chunks.flatMap(c => c.primitives);
    const animation = (name: string) => primitives.find(p => p.material.name === name)?.textureAnimation;
    expect(animation("sails")?.frameCount).toBe(240);
    expect(animation("fou_01")?.frameCount).toBe(21);
    expect(animation("searock1_lm1")?.frameCount).toBe(120);
    expect(animation("taki_shibu_1")?.sample(5).texture).toBeDefined();
    const runtime = parseRpm(files["Brickbloom.dll"], { allowedMagics: ["DLXF"] });
    expect(runtime.relocations.map(r => r.target.address).sort()).toEqual([0x2180038, 0x218187c, 0x219a458]);
    expect(files["runtime/actions.c"].length).toBeGreaterThan(0);
  });

  it("pairs all three doors and binds the five drops to separate Poké Ball pickups", () => {
    for (const area of kingdomAreas) {
      const events = files[area.name + "/events.bin"];
      expect(events[5]).toBe(area.zone === 385 ? 5 : 0);
      expect(events[6]).toBe(3);
      for (let i = 0; i < events[6]; i++) {
        const warp = 8 + 36 * events[5] + 20 * i;
        expect(readU16(events, warp)).toBe(area.zone === 385 ? 376 : 385);
        expect(readU16(events, warp + 2)).toBe(i);
      }
    }
    const route = files["route/events.bin"];
    const flags = new Set<number>();
    const drops = Array.from({ length: route[5] }, (_, i) => {
      const offset = 8 + 36 * i;
      const block = manifest.runtime.blocks[i];
      expect(block.takenFlag).toBe(readU16(route, offset + 8));
      expect(block.scriptId).toBe(7004);
      flags.add(block.takenFlag);
      flags.add(block.dropFlag);
      expect(readU16(route, offset + 28)).toBe(block.x);
      expect(readU16(route, offset + 30)).toBe(block.z - 1);
      expect(readU16(route, offset + 10)).toBe(7004);
      return [readU16(route, offset + 28), readU16(route, offset + 30)];
    });
    expect(flags.size).toBe(10);
    expect(drops).toEqual([[20, 51], [20, 14], [54, 38], [83, 54], [71, 45]]);
  });

  it("isolates the source bytes before the importer can modify them, even on a failed launch", async () => {
    const source = new Uint8Array(64);
    source.set(new TextEncoder().encode("IREO"), 12);
    const before = source.slice();
    const load = vi.spyOn(loader, "loadProjectFromRomBytes").mockImplementationOnce(async bytes => {
      bytes.fill(42);
      throw new Error("Test import failed");
    });
    try {
      await expect(kingdom.build(source, files, kingdom.start)).rejects.toThrow("Test import failed");
      expect(source).toEqual(before);
    } finally {
      load.mockRestore();
    }
  });

  it.each([["IRDO", 0], ["IREO", 1]] as const)("rejects %s revision %i before importing it", async (code, revision) => {
    const source = new Uint8Array(64);
    source.set(new TextEncoder().encode(code), 12);
    source[30] = revision;
    await expect(kingdom.build(source, files, kingdom.start)).rejects.toThrow(/US Black 2 revision 0/);
  });
});
