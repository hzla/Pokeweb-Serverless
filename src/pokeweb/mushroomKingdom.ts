import { unzipSync } from "fflate";
import { buildModelPrimitives, extractGameFreakContainer, loadAreaTextureAnimations, loadPropTextureAnimations, parseChunkBuildings, readNitroResources } from "./map3dModel";
import type { SampleChunk, SampleMap } from "./sampleMaps";

const route = { name: "route", zone: 385, events: 554, cells: [1065, 1066, 1067, 1068, 1069, 1070] };
const cellar = { name: "cellar", zone: 376, events: 545, cells: [1071, 1072, 1073] };
export const kingdomAreas = [route, cellar];
const outside = route.cells;
const village = { zoneId: route.zone, tileX: 52, tileZ: 14, height: 96, hint: "Head west across the bridge to the berry tree" };

export const mushroomKingdom: SampleMap = {
  title: "Mushroom Kingdom",
  game: "Black 2",
  gameCode: "IREO",
  thumbnail: new URL("../assets/sampleMaps/mushroomKingdom.png", import.meta.url),
  bundle: new URL("../assets/sampleMaps/mushroomKingdom.zip", import.meta.url),
  filename: "Mushroom-Kingdom.zip",
  start: village,
  build: async (source, files, start) => (await import("./mushroomKingdomTest")).buildMushroomKingdomTest(source, files, start),
  views: [
    { name: "Village", target: [4, 7, -17], pitch: 0.76, yaw: -0.12, distance: 27, chunks: outside },
    { name: "Full route", target: [0, 3, -1], pitch: 1.31, yaw: 0, distance: 82, chunks: outside,
      start: { zoneId: route.zone, tileX: 13, tileZ: 56, height: 0, hint: "Follow the yellow road north or press A facing a pipe" } },
    { name: "Blocks", target: [-29, 1.4, 20], pitch: 0.66, yaw: 0.1, distance: 14, chunks: outside,
      start: { zoneId: route.zone, tileX: 20, tileZ: 53, height: 0, hint: "Step under a ? block and press A. Collect the ball from the side" } },
    { name: "Berry Tree", target: [-32, 8, -21], pitch: 0.62, yaw: -0.12, distance: 16, chunks: outside,
      start: { ...village, tileX: 16, hint: "Enter the tree and walk east to the village market" } },
    { name: "Waterfall", target: [-18, 3, -3], pitch: 0.72, yaw: 0.22, distance: 23, chunks: outside,
      start: { zoneId: route.zone, tileX: 24, tileZ: 32, height: 0, hint: "Follow the west bank to the stairs" } },
    { name: "Windmill", target: [37, 2, 15], pitch: 0.63, yaw: 0.18, distance: 18, chunks: outside,
      start: { zoneId: route.zone, tileX: 85, tileZ: 50, height: 0, hint: "Enter the mill to see the berry press" } },
    { name: "Cellar", target: [-38, 1, -7], pitch: 0.74, yaw: 0.22, distance: 15, chunks: cellar.cells,
      start: { zoneId: cellar.zone, tileX: 6, tileZ: 11, height: 0, hint: "Walk north, then east to the market" } },
    { name: "Workshop", target: [33.5, 1, -1], pitch: 0.8, yaw: 0, distance: 12, chunks: cellar.cells,
      start: { zoneId: cellar.zone, tileX: 81, tileZ: 17, height: 0, hint: "Walk south to leave the windmill" } },
  ],
  unpack(bytes) {
    const files = unzipSync(bytes);
    const warnings: string[] = [], chunks: SampleChunk[] = [];
    const textures = readNitroResources(files["textures.btx"]);
    const props = readNitroResources(files["props/textures.btx"]);
    const textureAnimations = loadAreaTextureAnimations({
      textureSrt: { files: [files["scroll.bta"]] }, texturePat: { files: [files["patterns.bin"]] },
    }, { srtAnimeIdx: 0, patAnimeIdx: 0 }, warnings);
    for (const area of kingdomAreas) {
      area.cells.forEach((id, i) => {
        const [model, , placements] = extractGameFreakContainer(files[id + ".bin"]).files;
        const x = (i % 3 - 1) * 512, z = area === cellar ? 0 : (i < 3 ? -256 : 256);
        const primitives = buildModelPrimitives({ ...textures, models: readNitroResources(model).models }, warnings, { textureAnimations });
        // The decoder normalizes a mirrored UV period to one. Three.js
        // mirrors every other repeat, so the period has to span two units.
        for (const { material, uvs } of primitives) {
          if (!uvs || !(material.flipS || material.flipT)) continue;
          for (let k = 0; k < uvs.length; k += 2) {
            if (material.flipS) uvs[k] *= 2;
            if (material.flipT) uvs[k + 1] *= 2;
          }
        }
        chunks.push({ id, x, z, primitives });
        // The mill sails belong to the terrain. The fountain and river rocks
        // are separate placed models and follow their containing cell.
        for (const object of parseChunkBuildings(placements, warnings, id)) {
          const uid = object.modelUid;
          const resources = { ...props, models: readNitroResources(files["props/" + uid + ".nsbmd"]).models };
          const animations = loadPropTextureAnimations(files["props/" + uid + ".bin"], resources, uid, warnings);
          chunks.push({ id, x: x + object.x, z: z - object.z, translation: () => [0, object.y, 0],
            primitives: buildModelPrimitives(resources, warnings, { textureAnimations: animations }) });
        }
      });
    }
    return { files, chunks, warnings };
  },
};
