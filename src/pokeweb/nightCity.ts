import { unzipSync } from "fflate";
import { buildModelPrimitives, extractGameFreakContainer, loadAreaTextureAnimations, parseChunkBuildings, readNitroResources } from "./map3dModel";
import { nitroIdentityPose, readNitroJointAnimation } from "./nitroAnimation";
import type { SampleChunk, SampleMap } from "./sampleMaps";

// Each district owns a 64×32 matrix. The station facade and the plaza's
// exit deck occupy the same space, so show only one district at a time.
const market = { name: "market", zone: 385, area: 202, events: 554, cells: [1067, 1068], buildings: 50 };
const plaza = { name: "plaza", zone: 376, area: 194, events: 545, cells: [1065, 1066], buildings: 48 };
export const nightCityDistricts = [market, plaza];
const truck = -1;
const streets = [...market.cells, truck];
const arrival = { zoneId: market.zone, tileX: 32, tileZ: 26, height: 0, hint: "Walk north through the station to Corporate Plaza" };

export const nightCity: SampleMap = {
  title: "Night City",
  game: "Black 2",
  gameCode: "IREO",
  thumbnail: new URL("../assets/sampleMaps/nightCity.png", import.meta.url),
  bundle: new URL("../assets/sampleMaps/nightCity.zip", import.meta.url),
  filename: "Night-City.zip",
  start: arrival,
  build: async (source, files, start) => (await import("./nightCityTest")).buildNightCityTest(source, files, start),
  views: [
    { name: "Market Street", target: [0, 2, 15], pitch: 0.77, yaw: -0.16, distance: 36, chunks: streets },
    { name: "Neon Crossing", target: [0, 1.6, 11], pitch: 0.64, yaw: 0.09, distance: 17, chunks: streets,
      start: { ...arrival, tileZ: 13, hint: "Head east to the canal" } },
    { name: "Canal", target: [20, 1.2, 9], pitch: 0.63, yaw: -0.19, distance: 16, chunks: streets,
      start: { ...arrival, tileX: 52, tileZ: 6, hint: "Canal footbridge · Look north toward the waterfall" } },
    { name: "Corporate Plaza", target: [0, 3, -15], pitch: 0.68, yaw: 0.2, distance: 38, chunks: plaza.cells,
      start: { zoneId: plaza.zone, tileX: 32, tileZ: 27, height: 0, hint: "Walk south to return to Market Street" } },
    { name: "Monument", target: [0, 5, -14], pitch: 0.32, yaw: -0.42, distance: 16, chunks: plaza.cells,
      start: { zoneId: plaza.zone, tileX: 32, tileZ: 24, height: 0, hint: "Monument · Take either staircase to the terrace" } },
    { name: "Sakura Row", target: [-21, 3.2, -24], pitch: 0.45, yaw: 0.23, distance: 11, chunks: plaza.cells,
      start: { zoneId: plaza.zone, tileX: 11, tileZ: 8, height: 16, hint: "West terrace · Go right to the stairs" } },
  ],
  unpack(bytes) {
    const files = unzipSync(bytes);
    const warnings: string[] = [], chunks: SampleChunk[] = [];
    for (const district of nightCityDistricts) {
      const prefix = district.name + "/";
      const textures = readNitroResources(files[prefix + "textures.btx"]);
      const patterns = files[prefix + "patterns.bin"];
      const textureAnimations = loadAreaTextureAnimations({
        textureSrt: { files: [files[prefix + "scroll.bta"]] }, texturePat: { files: patterns ? [patterns] : [] },
      }, { srtAnimeIdx: 0, patAnimeIdx: patterns ? 0 : 255 }, warnings);
      district.cells.forEach((id, index) => {
        const [model, , placements] = extractGameFreakContainer(files[id + ".bin"]).files;
        const x = index ? 256 : -256, z = district === market ? 256 : -256;
        const primitives = buildModelPrimitives({ ...textures, models: readNitroResources(model).models }, warnings, { textureAnimations });
        chunks.push({ id, x, z, primitives });
        // The only placed object is the truck. Use its actual root motion so
        // scrubbing or pausing the area clock also stops road traffic.
        for (const object of parseChunkBuildings(placements, warnings, id)) {
          const motion = readNitroJointAnimation(files["truck/object.bin"].subarray(36), [nitroIdentityPose()]);
          const resources = { ...readNitroResources(files["truck/textures.btx"]), models: readNitroResources(files["truck/model.nsbmd"]).models };
          chunks.push({
            id: truck, x: x + object.x, z: z - object.z,
            primitives: buildModelPrimitives(resources, warnings, { includeHiddenMaterials: true }),
            translation(frame) {
              const [dx, dy, dz] = motion.sample(frame % motion.frameCount)[0].translation;
              return [dx, object.y + dy, dz];
            },
          });
        }
      });
    }
    return { files, warnings, chunks };
  },
};
