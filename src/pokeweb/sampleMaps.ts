import { unzipSync } from "fflate";
import { buildModelPrimitives, extractGameFreakContainer, loadAreaTextureAnimations, readNitroResources } from "./map3dModel";
import { nightCity } from "./nightCity";
import { mushroomKingdom } from "./mushroomKingdom";

type SampleStart = { hint: string } & (
  | { line: number; front: number; side: number }
  | { zoneId: number; tileX: number; tileZ: number; height: number }
);

export type SampleView = {
  name: string;
  target: [number, number, number];
  yaw: number;
  pitch: number;
  distance: number;
  chunks: number[];
  start?: SampleStart;
};

export type SampleMap = {
  title: string;
  game: string;
  thumbnail: URL;
  bundle: URL;
  filename: string;
  views: SampleView[];
  build: (source: Uint8Array, files: Record<string, Uint8Array>, start: SampleStart) => Promise<{ romBytes: Uint8Array; saveBytes: Uint8Array; menuSkip: boolean }>;
  gameCode: string;
  start: SampleStart;
  unpack: (bytes: Uint8Array) => SampleData;
};

export type SampleChunk = {
  id: number; x: number; z: number; primitives: ReturnType<typeof buildModelPrimitives>;
  translation?: (frame: number) => [number, number, number];
};
type SampleData = { files: Record<string, Uint8Array>; chunks: SampleChunk[]; warnings: string[] };

const exterior = [1061, 1062, 1064];
const gallery = -1, mountains = -2;
const aqueduct = [1063, mountains];
const southGate = { line: 0, front: 1, side: 25, hint: "Up through the Grand Aqueduct to the balcony" };
export const sampleMaps: SampleMap[] = [{
  title: "Sky Castle",
  game: "Black 2",
  gameCode: "IREO",
  unpack: unpackSkyCastle,
  thumbnail: new URL("../assets/sampleMaps/skyCastle.png", import.meta.url),
  bundle: new URL("../assets/sampleMaps/skyCastle.zip", import.meta.url),
  filename: "Sky-Castle.zip",
  start: { line: 2, front: 24, side: 25, hint: "Root Gallery · Up, then Right, then Down to the garden" },
  build: async (source, files, start) => (await import("./skyCastleTest")).buildSkyCastleTest(source, files, start),
  // Camera targets and distances in tiles, measured from the island center.
  views: [
    { name: "Island", target: [0, -5, 0], pitch: 0.44, yaw: 0.44, distance: 88, chunks: exterior },
    { name: "Garden", target: [0, 4, 12], pitch: 0.44, yaw: 0.09, distance: 26, chunks: exterior },
    { name: "Waterfall", target: [22, -1, 0], pitch: 0.5, yaw: 1.1, distance: 32, chunks: exterior },
    { name: "Root Gallery", target: [3.7, -98.5, -10], pitch: 0.46, yaw: Math.PI - 0.17, distance: 10, chunks: [gallery] },
    { name: "Grand Aqueduct", target: [-8, -221.8, -1], pitch: 0.34, yaw: 0.12, distance: 16, chunks: aqueduct, start: southGate },
    { name: "Balcony", target: [-8, -221.8, -38], pitch: 0.18, yaw: 0, distance: 12.5, chunks: aqueduct, start: southGate },
  ],
}, nightCity, mushroomKingdom];

// The DS stores unrelated scenery in the same cell to fit the per-model budget.
// Keep the original indices in the emulator files and split only the preview.
function splitBelow(cell: SampleChunk, id: number, height: number): SampleChunk {
  const lower: SampleChunk = { ...cell, id, primitives: [] };
  const upper: SampleChunk["primitives"] = [];
  for (const p of cell.primitives) {
    const inside: number[] = [], outside: number[] = [];
    for (let i = 0; i < p.indices.length; i += 3) {
      const face = p.positions[p.indices[i] * 3 + 1] < height * 16 ? inside : outside;
      face.push(p.indices[i], p.indices[i + 1], p.indices[i + 2]);
    }
    if (inside.length) lower.primitives.push({ ...p, indices: Uint16Array.from(inside) });
    if (outside.length) upper.push({ ...p, indices: Uint16Array.from(outside) });
  }
  cell.primitives = upper;
  return lower;
}

function unpackSkyCastle(bytes: Uint8Array): SampleData {
  const files = unzipSync(bytes);
  const warnings: string[] = [];
  const textures = readNitroResources(files["textures.btx"]);
  const textureAnimations = loadAreaTextureAnimations({
    textureSrt: { files: [files["scroll.bta"]] },
    texturePat: { files: [files["patterns.bin"]] },
  }, { srtAnimeIdx: 0, patAnimeIdx: 0 }, warnings);
  // Matrix order is west to east, then north to south. All cells share the texture bank.
  const chunks = [1061, 1063, 1062, 1064].map((id, index) => {
    const model = readNitroResources(extractGameFreakContainer(files[id + ".bin"]).files[0]);
    const primitives = buildModelPrimitives({ ...textures, models: model.models }, warnings, { textureAnimations });
    return { id, x: index % 2 ? 256 : -256, z: index < 2 ? -256 : 256, primitives };
  });
  // Cell 1062 shares the gallery with the outer ring. The distant peaks
  // visible from the balcony are stored with the keep in 1061.
  // The gallery's tall backing wall reaches -61, well above its floor at -108.
  chunks.push(splitBelow(chunks[2], gallery, -40), splitBelow(chunks[0], mountains, -155));

  // The orbit camera can move outside the game sky. Scale the backdrop about
  // the island center and omit the distant fog strip that needs DS alpha blending.
  const sky = chunks[0];
  sky.primitives = sky.primitives.filter(p => p.material.name !== "air");
  for (const { material, positions } of sky.primitives) {
    if (!["glow", "below"].includes(material.name)) continue;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = (positions[i] + sky.x) * 3 - sky.x;
      positions[i + 2] = (positions[i + 2] + sky.z) * 3 - sky.z;
      positions[i + 1] *= 3;
    }
  }
  return { files, chunks, warnings };
}
