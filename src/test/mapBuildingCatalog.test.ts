import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readU16 } from "../nds/binary";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { buildModelPrimitives, extractGameFreakContainer, loadMap3dZone, readNitroResources } from "../pokeweb/map3dModel";
import { MAP_BUILDING_TYPES, mapBuildingsIn, mapBuildingType, searchMapBuildings } from "../pokeweb/mapBuildingCatalog";
import { propPreview } from "../pokeweb/mapBrushPreview";
import { placeMapProps, removeMapProps, undoMapProps } from "../pokeweb/mapProps";
import { romFixtureExists } from "./romFixtures";

const labels = (query: string) => searchMapBuildings(query).types.map(type => type.label);

describe("building search", () => {
  it("lists every model with a name, tags and a footprint that fits a chunk", () => {
    expect(MAP_BUILDING_TYPES).toHaveLength(668);
    expect(new Set(MAP_BUILDING_TYPES.map(type => type.id)).size).toBe(668);
    for (const { label, tags, blocked } of MAP_BUILDING_TYPES) {
      expect(label && tags.length, label).toBeTruthy();
      expect(blocked.length <= 32 && blocked[0].length <= 32 && blocked.every(row => row.length === blocked[0].length), label).toBe(true);
    }
  });

  it("finds Striaton's arches by place, kind and color", () => {
    expect(labels("striaton arch").slice(0, 2).sort()).toEqual(["Large stone gateway arch", "Vine trellis arch"]);
    expect(labels("beige arch striaton")[0]).toBe("Large stone gateway arch");
    expect(labels("Striaton")).toEqual(expect.arrayContaining(["Large stone gateway arch", "Vine trellis arch", "Topiary with crest"]));
    expect(labels("bushes")).toEqual(expect.arrayContaining(["Topiary with crest", "Trimmed hedge"]));
  });

  it("tells routes apart by number and forgives accents, spelling and part words", () => {
    expect(searchMapBuildings("route 4").types.every(type => type.locations.includes("Route 4"))).toBe(true);
    expect(labels("pokemon centre")[0]).toBe("Pokémon Center");
    expect(labels("grey train")).toContain("Gray and green train");
    expect(labels("lightho")).toContain("White lighthouse");
  });

  it("falls back to the closest buildings, and lists stand-ins last", () => {
    const { types, exact } = searchMapBuildings("windmill zzzz");
    expect(exact).toBe(false);
    expect(types[0].label).toBe("Stone windmill");
    expect(searchMapBuildings("zzzz").types).toEqual([]);
    const rocks = searchMapBuildings("rock").types.map(type => type.tags.includes("placeholder"));
    expect(rocks.indexOf(true)).toBeGreaterThan(rocks.lastIndexOf(false));
  });

  it("lists a place's own buildings before ones found everywhere", () => {
    const here = mapBuildingsIn("Striaton City");
    expect(here[0].locations).toEqual(["Striaton City"]);
    expect(here.at(-1)!.locations.length).toBeGreaterThan(5);
  });
});

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");

describe.skipIf(!romFixtureExists(romPath))("painting any building on White 2", () => {
  const texturedAs = (model: Uint8Array, pack: Uint8Array) => {
    const bank = readNitroResources(pack);
    return buildModelPrimitives({ ...readNitroResources(model), textures: bank.textures, palettes: bank.palettes }, []).map(primitive => primitive.material.texture?.rgba);
  };

  it("brings the building, its door and its art to another area, and erasing gives the tiles back", async () => {
    const bytes = new Uint8Array(readFileSync(romPath));
    const project = await loadProjectFromRomBytes(bytes, "cleanwhite2.nds", { selectedNarcs: ["headers", "maps", "matrix"] });
    project.originalRomBytes = bytes;
    const scene = await loadMap3dZone(project, 427, { season: "spring" }), chunk = scene.chunks[0], bundle = scene.areaMetadata.buildingsId;
    const tile = { matrixX: chunk.matrixX, matrixY: chunk.matrixY, tileX: 17, tileY: 20 };
    // A house whose door is a second model, indoor furniture, and a model whose texture names Aspertia uses for other art.
    for (const id of ["building-e44", "building-i35", "building-i2"]) {
      const type = mapBuildingType(id)!, before = new Map([...project.narcs.maps!.rawFiles].map((file, map) => [map, file]));
      const stroke = await placeMapProps(project, scene, [tile], id, 0, { allowBlocked: true });
      expect(stroke.count, type.label).toBe(1);
      const files = extractGameFreakContainer(project.narcs.exterior_building_models!.rawFiles[bundle]).files, count = files.length / 2;
      const record = Object.values(project.mapPropOriginals![stroke.maps[0].id])[0].record, uid = parseInt(record.slice(28), 16);
      const at = (wanted: number) => files.slice(0, count).findIndex(meta => readU16(meta, 0) === wanted);
      expect(uid).toBeLessThan(512);
      expect(count).toBeLessThan(128);
      const placed = texturedAs(files[count + at(uid)], project.narcs.exterior_building_textures!.rawFiles[bundle]);
      const art = (await propPreview(project, type))!.map(primitive => primitive.material.texture?.rgba);
      expect(placed, type.label).toEqual(art);
      if (id === "building-e44") expect(at(readU16(files[at(uid)], 4)), "door").toBeGreaterThanOrEqual(0);
      const removed = await removeMapProps(project, scene, [tile]);
      expect(removed.count).toBe(1);
      for (const { id: map } of stroke.maps) expect(extractGameFreakContainer(project.narcs.maps!.rawFiles[map]).files[1]).toEqual(extractGameFreakContainer(before.get(map)!).files[1]);
      undoMapProps(project, removed);
      undoMapProps(project, stroke);
      expect(project.mapPropOriginals).toBeUndefined();
    }
  }, 120_000);
});
