import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { readGen5MapBin } from "../pokeweb/gen5MapImportFormats";
import { decodeTexture, invalidateMap3dAssets, loadMap3dZone, readNitroResources, type Map3dTile } from "../pokeweb/map3dModel";
import type { BrushVertex } from "../pokeweb/mapBrushGeometry";
import { permission } from "../pokeweb/mapBrushStroke";
import { terrainModelLayout } from "../pokeweb/mapGrassGeometry";
import { PATH_BORDERS, PATH_MATERIALS, PATHS, usablePathStyle, type PathBorder, type PathMaterial } from "../pokeweb/mapPathCatalog";
import { borderRegions, drawPaths, type PathAt, type PathBase, type PathGround, type PathTile } from "../pokeweb/mapPathShape";
import { readPlacedPaths, redoMapPaths, strokeMapPaths, undoMapPaths } from "../pokeweb/mapPaths";
import { placeMapStamps, undoMapStamps } from "../pokeweb/mapStamps";
import { MAP_STAMP_TYPES } from "../pokeweb/mapStampCatalog";
import { romFixtureExists } from "./romFixtures";

const OPEN: PathGround = { native: () => false, open: () => true, rim: () => undefined };
const area = (corners: readonly (readonly [number, number])[]) => Math.abs(corners.reduce((sum, [x, z], i) => { const [nx, nz] = corners[(i + 1) % corners.length]; return sum + x * nz - nx * z; }, 0)) / 2;
const flat = (face: readonly BrushVertex[]) => face.map(v => [v.position[0], v.position[2]] as const);
/** Paths drawn as text in one chunk, `P` being path. */
function draw(rows: string[], border: PathBorder, { material = "dirt" as PathMaterial, details = false, shift = 0 } = {}) {
  const tile: PathTile = { material, border, details, ground: 0, bare: false };
  const at: PathAt = (x, z) => rows[z]?.[x + shift] === "P" ? tile : undefined;
  const tiles = new Map(Array.from({ length: 1024 }, (_, i) => i).filter(i => at(i % 32, i >> 5)).map(i => [i, tile]));
  const faces = { edge: [] as BrushVertex[][], fill: [] as BrushVertex[][], rocks: [] as BrushVertex[][], worn: [] as BrushVertex[][], glow: [] as BrushVertex[][] };
  drawPaths(tiles, at, OPEN, (part, _, face) => faces[part].push(face));
  return faces;
}
const YARD = ["", "", ...Array(8).fill("..PPPPPPPPPPPP"), ...Array(8).fill("......PPP")] as string[];

describe("path borders", () => {
  it("shares a tile between the borders around it without gaps or overlaps", () => {
    for (let land = 0; land < 256; land++) {
      const around = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
      const regions = borderRegions((dx, dz) => !(land & (1 << around.findIndex(([x, z]) => x === dx && z === dz))));
      if (land) expect(regions.reduce((sum, region) => sum + area(region.corners), 0), `land ${land}`).toBeCloseTo(256, 3);
      else expect(regions).toEqual([]);
    }
  });

  it("follows the tiles when straight, and keeps their area whatever the border", () => {
    const outer = draw(YARD, "straight").edge.flatMap(face => face.filter(v => (v.texcoord! >>> 16) === 0));
    expect(outer.length).toBeGreaterThan(0);
    for (const { position } of outer) expect([position[0] % 16, position[2] % 16].some(n => Math.abs(n) < 1e-6)).toBe(true);
    const size = (border: PathBorder) => draw(YARD, border).edge.reduce((sum, face) => sum + area(flat(face)), 0);
    for (const border of PATH_BORDERS.filter(entry => entry !== "none")) expect(Math.abs(size(border) / size("straight") - 1), border).toBeLessThan(0.15);
  });

  it("bends borders by at most half a tile", () => {
    for (const material of PATH_MATERIALS.filter(entry => PATHS[entry].edge)) for (const border of ["angled", "wavy", "rough"] as const) {
      const straight = draw(YARD, "straight", { material }), bent = draw(YARD, border, { material });
      expect(bent.edge.length).toBe(straight.edge.length);
      let most = 0;
      bent.edge.forEach((face, i) => face.forEach((v, k) => { for (const axis of [0, 2]) most = Math.max(most, Math.abs(v.position[axis] - straight.edge[i][k].position[axis])); }));
      expect(most).toBeGreaterThan(4);
      expect(most).toBeLessThanOrEqual(8 + 1e-6);
    }
  });

  it("covers every painted tile, border and surface together, for every material", () => {
    const covered = (faces: BrushVertex[][], x: number, z: number) => faces.some(face => {
      const turns = face.map((v, i) => { const a = v.position, b = face[(i + 1) % face.length].position; return Math.sign((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])); });
      return turns.every(turn => turn >= 0) || turns.every(turn => turn <= 0);
    });
    for (const material of PATH_MATERIALS) for (const border of ["straight", "none"] as const) {
      const { edge, fill } = draw(YARD, border, { material }), faces = [...edge, ...fill];
      if (border === "none") expect(edge).toEqual([]);
      YARD.forEach((row, tz) => [...row].forEach((cell, tx) => {
        if (cell === "P") for (const dz of [1.3, 6.7, 9.3, 14.7]) for (const dx of [1.3, 6.7, 9.3, 14.7]) expect(covered(faces, (tx - 16) * 16 + dx, (tz - 16) * 16 + dz), `${material} ${border} ${tx},${tz} ${dx},${dz}`).toBe(true);
      }));
    }
  });

  it("draws a painted ground below a path only where the path leaves it showing", () => {
    const lawn: PathBase = { material: "nimbasaPavement", border: "straight", details: false, bare: false };
    const area = (border: PathBorder) => {
      const at: PathAt = (x, z) => x < 4 || x > 11 || z < 4 || z > 11 ? undefined
        : x === 7 || x === 8 ? { material: "virbankRoad", border, details: false, ground: 0, bare: true, base: lawn } : { ...lawn, ground: 0 };
      const tiles = new Map(Array.from({ length: 1024 }, (_, i) => [i, at(i % 32, i >> 5)] as const).filter((entry): entry is [number, PathTile] => Boolean(entry[1])));
      const kerb: BrushVertex[][] = [], floor: BrushVertex[][] = [];
      drawPaths(tiles, at, OPEN, (part, tile, face) => { if (tile.material === "nimbasaPavement") (part === "edge" ? kerb : floor).push(face); });
      return { kerb, floor };
    };
    // The pavement's own kerb runs around its outside, not along the road through it.
    for (const { position: [x] } of area("straight").kerb.flat()) expect(x <= -9 * 16 + 1e-6 || x >= -7 * 16 - 1e-6).toBe(true);
    const reach = ({ floor, kerb }: { floor: BrushVertex[][]; kerb: BrushVertex[][] }) => [...floor, ...kerb].flat().filter(v => v.position[0] > -9 * 16 + 5 && v.position[0] < -7 * 16 - 5).length;
    expect(reach(area("straight"))).toBe(0);
    expect(reach(area("angled"))).toBeGreaterThan(0);
  });

  it("looks the same from both sides of a chunk border, and every time", () => {
    const rows = ["", ...Array(4).fill("P".repeat(64))] as string[];
    for (const border of PATH_BORDERS.filter(entry => entry !== "none")) {
      const rim = (faces: BrushVertex[][], x: number) => [...new Set(faces.flat().filter(v => Math.abs(v.position[0] - x) < 9 && (v.texcoord! >>> 16) === 0).map(v => v.position[2].toFixed(3)))];
      const [left, right] = [draw(rows, border), draw(rows, border, { shift: 32 })];
      expect(rim(left.edge, 256).some(z => rim(right.edge, -256).includes(z)), border).toBe(true);
      expect(draw(rows, border)).toEqual(left);
    }
  });

  it("scatters rocks and worn spots only where asked, a few per path", () => {
    const rows = Array(32).fill("P".repeat(32)) as string[], { rocks, worn } = draw(rows, "straight", { details: true });
    expect(rocks.length + worn.length).toBeGreaterThan(30);
    expect(rocks.length + worn.length).toBeLessThanOrEqual(64);
    expect(draw(rows, "straight").rocks).toEqual([]);
    expect(usablePathStyle({ material: "road", border: "wavy", details: true }).details).toBe(false);
  });
});

const romPath = resolve(process.cwd(), "../cleanwhite2.nds");
const describeRom = romFixtureExists(romPath) ? describe : describe.skip;
describeRom("path brush on White 2", () => {
  const load = async (zone: number) => {
    invalidateMap3dAssets();
    const project = await loadProjectFromRomBytes(new Uint8Array(readFileSync(romPath)), "white2.nds");
    const scene = await loadMap3dZone(project, zone, { season: "spring" });
    return { project, scene };
  };
  const block = (matrixX: number, matrixY: number, x0: number, z0: number, x1: number, z1: number): Map3dTile[] =>
    Array.from({ length: (x1 - x0 + 1) * (z1 - z0 + 1) }, (_, i) => ({ matrixX, matrixY, tileX: x0 + i % (x1 - x0 + 1), tileY: z0 + Math.floor(i / (x1 - x0 + 1)) }));

  it("paints a path, clears the flowers under it and brings everything back when erased", async () => {
    const { project, scene } = await load(385), before = project.narcs.maps!.rawFiles[554].slice();
    const tiles = block(0, 0, 5, 12, 24, 16), native = terrainModelLayout(readGen5MapBin(before).files[0]).shapes;
    const stroke = await strokeMapPaths(project, scene, tiles, { material: "dirt", border: "wavy", details: true });
    expect(stroke.count).toBe(100);
    expect(stroke.textures).toEqual([]); // The area has the art.
    const painted = readGen5MapBin(project.narcs.maps!.rawFiles[554]).files;
    expect(readPlacedPaths(painted[0]).size).toBe(100);
    expect(terrainModelLayout(painted[0]).shapes.slice(0, native.length).some((shape, i) => Buffer.compare(shape.list, native[i].list))).toBe(true);
    expect(permission(painted[1], 13 * 32 + 8)).toEqual({ tileClass: 0, flags: 0x80 });
    undoMapPaths(project, stroke);
    expect(Buffer.compare(project.narcs.maps!.rawFiles[554], before)).toBe(0);
    redoMapPaths(project, stroke);
    const again = await loadMap3dZone(project, 385, { season: "spring" });
    const erased = await strokeMapPaths(project, again, tiles, undefined);
    expect(erased.count).toBe(100);
    const after = readGen5MapBin(project.narcs.maps!.rawFiles[554]).files, original = readGen5MapBin(before).files;
    expect(Buffer.compare(after[1], original[1])).toBe(0);
    terrainModelLayout(after[0]).shapes.slice(0, native.length).forEach((shape, i) => expect(Buffer.compare(shape.list, native[i].list)).toBe(0));
    expect(project.mapPathOriginals ?? {}).toEqual({});
  }, 60_000);

  it("remembers every material and border, and takes a path off its ground before the ground", async () => {
    const { project, scene } = await load(385), before = project.narcs.maps!.rawFiles[554].slice();
    const at = (tiles: Map3dTile[], style?: { material: PathMaterial; border: PathBorder }) => strokeMapPaths(project, scene, tiles, style && { ...style, details: false });
    const placed = () => readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[554]).files[0]);
    for (const material of PATH_MATERIALS) {
      const stroke = await at(block(0, 0, 16, 20, 19, 22), { material, border: "rough" });
      expect(placed().get(20 * 32 + 16), material).toMatchObject({ material, border: PATHS[material].edge ? "rough" : "none" });
      undoMapPaths(project, stroke);
    }
    expect(Buffer.compare(project.narcs.maps!.rawFiles[554], before)).toBe(0);
    await at(block(0, 0, 14, 19, 20, 25), { material: "nimbasaPavement", border: "none" });
    const ground = placed(), road = block(0, 0, 16, 19, 18, 25);
    await at(road, { material: "nimbasaStreet", border: "angled" });
    expect(placed().get(20 * 32 + 17)?.material).toBe("nimbasaStreet");
    await at(road);
    expect(placed()).toEqual(ground);
    await at(block(0, 0, 14, 19, 20, 25));
    expect(placed().size).toBe(0);
    expect(project.mapPathOriginals ?? {}).toEqual({});
  }, 120_000);

  it("lays a whole ground below the paths already there", async () => {
    const { project, scene } = await load(385), path = block(0, 0, 17, 19, 19, 25);
    await strokeMapPaths(project, scene, path, { material: "dirt", border: "wavy", details: false });
    await strokeMapPaths(project, scene, block(0, 0, 0, 0, 31, 31), { material: "redEarth", border: "none", details: false }, { below: true });
    const placed = readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[554]).files[0]);
    expect(placed.get(20 * 32 + 18)).toMatchObject({ material: "dirt", bare: true });
    expect(placed.get(20 * 32 + 21)?.material).toBe("redEarth");
    await strokeMapPaths(project, scene, path, undefined);
    expect(readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[554]).files[0]).get(20 * 32 + 18)?.material).toBe("redEarth");
  }, 60_000);

  it("opens the map's own path up to one painted beside it", async () => {
    const { project, scene } = await load(389), { matrixX, matrixY, chunkId } = scene.chunks[0];
    await strokeMapPaths(project, scene, block(matrixX, matrixY, 4, 12, 7, 14), { material: "dirt", border: "straight", details: false });
    const placed = readPlacedPaths(readGen5MapBin(project.narcs.maps!.rawFiles[chunkId]).files[0]);
    expect(placed.size).toBeGreaterThan(12);
    expect(Math.max(...[...placed.keys()].map(index => index % 32))).toBe(8);
  }, 60_000);

  it("clears the dirt path's grass off grass, and brings art to areas without it", async () => {
    const { project, scene } = await load(138);
    const stroke = await strokeMapPaths(project, scene, block(0, 2, 6, 10, 20, 12), { material: "dirt", border: "wavy", details: false });
    expect(stroke.count).toBeGreaterThan(20);
    const bank = readNitroResources(stroke.textures[0].after), strip = bank.textures.find(texture => texture.name === "r_michi01a")!;
    const { rgba } = decodeTexture(strip, bank.palettes.find(palette => palette.name === "r_michi01a_pl"))!;
    expect([...rgba.slice(0, 32 * 4)].filter((_, i) => i % 4 === 3).every(alpha => alpha === 0)).toBe(true);
    expect([...rgba.slice(-32 * 4)].filter((_, i) => i % 4 === 3).every(alpha => alpha === 255)).toBe(true);
  }, 60_000);

  it("cuts every path detail from the vanilla maps", async () => {
    const { project, scene } = await load(385);
    for (const type of MAP_STAMP_TYPES.filter(entry => entry.category === "Paths")) {
      const stroke = await placeMapStamps(project, scene, [{ matrixX: 0, matrixY: 0, tileX: 12, tileY: 10 }], type.id, 0, { allowBlocked: true });
      expect(stroke.count, type.id).toBe(1);
      undoMapStamps(project, stroke);
    }
  }, 60_000);
});
