import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { getRomFileBytes } from "../pokeweb/fileSystemModel";
import { readFieldCameraBindings } from "../pokeweb/fieldCameraLookup";
import { gen5RomArchive } from "../pokeweb/gen5UiImages";
import { itemSpriteSources } from "../pokeweb/itemSpriteModel";
import { map3dSnapshotInputs } from "../pokeweb/map3dModel";
import type { MastersheetBundle } from "../pokeweb/mastersheetBundle";
import { getPokemonIconPaletteAssignment, getPokemonIconPalettes, getPokemonSpriteEntry, iconFileIndex, resolvePokemonIconAddress, resolvePokemonSpriteId } from "../pokeweb/pokemonSpriteModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { tmTypePalette } from "../pokeweb/tmModel";
import { ensureTrainerSpriteStore, trainerClassSpriteFiles } from "../pokeweb/trainerSpriteModel";
import { typeIconPalettes } from "../pokeweb/typeIconPalettes";
import { RENDER_VERSION } from "./assets";
import { moveFrameSources } from "./moveFrames";
import { fingerprint, placementData } from "./siteUpdate";

/** Only the selected source members affect reuse. An unrelated edit changes the ROM checksum. */
export function siteImageSources(project: ProjectState, bundle: MastersheetBundle) {
  const hashes = new WeakMap<Uint8Array, Promise<string>>();
  const zones = new Map<number, ReturnType<typeof map3dSnapshotInputs>>();
  const archive = (path: string) => gen5RomArchive(project, path);
  let items: ReturnType<typeof itemSpriteSources> | undefined;
  let trainers: Promise<boolean> | undefined;
  let cameras: ReturnType<typeof snapshotCameras> | undefined;
  let fieldReady: Promise<unknown> | undefined;
  const zone = (id: number) => {
    let result = zones.get(id);
    if (!result) {
      // The first zone loads the shared archives. Avoid loading them concurrently.
      result = fieldReady ? fieldReady.then(() => map3dSnapshotInputs(project, id)) : map3dSnapshotInputs(project, id);
      fieldReady ??= result.catch(() => undefined);
      zones.set(id, result);
    }
    return result;
  };

  async function inputs(key: string) {
    const [kind, name] = key.split("/");
    const [id, form = 0] = name.match(/\d+/gu)?.map(Number) ?? [];
    switch (kind) {
      case "pokemon": {
        const { files } = getPokemonSpriteEntry(project, resolvePokemonSpriteId(project, id, form));
        return [files[0], files[18]]; // male front, normal palette
      }
      case "icons": {
        const icon = resolvePokemonIconAddress(project, id, form);
        const palette = getPokemonIconPaletteAssignment(project, icon.paletteKey, "male").paletteId;
        const colors = getPokemonIconPalettes(project);
        return [project.narcs.pokemon_icons?.rawFiles[iconFileIndex(project, icon.archiveSpriteId, "male")], colors[palette] ?? colors[0]];
      }
      case "items": {
        items ??= itemSpriteSources(project, project.originalRomBytes!);
        const type = /^tm-([a-z]+)\.png$/u.exec(name)?.[1];
        return type ? items(328, tmTypePalette(type)) : items(id);
      }
      case "trainers":
        await (trainers ??= ensureTrainerSpriteStore(project));
        return trainerClassSpriteFiles(project, id);
      case "maps": {
        const { terrain, npcs } = await zone(id);
        return [terrain, npcs];
      }
      case "scenes":
        return Promise.all(bundle.trainers[id].placements.map(async (placement) => {
          const { zoneId, objCode } = placement;
          const { terrain, npcs, actor, preset, boundary } = await zone(zoneId);
          // Other trainers aren't in this crop. Copies of this sprite can be stand-ins for off-map NPCs.
          cameras ??= snapshotCameras(project);
          const copies = npcs.filter((npc) => npc.objCode === objCode);
          return [placementData(placement), terrain, actor(objCode), copies, cameras(zoneId, preset, boundary)];
        }));
      case "types":
      case "categories": {
        const files = archive("a/0/8/2");
        const palette = kind === "types" ? typeIconPalettes(project.arm9)[id] : Number(id === 2);
        return [files[(kind === "types" ? 0x22 : 0x38) + id], files[0x21]?.subarray(40 + palette * 32, 72 + palette * 32), files[0x3c], files[0x3f]];
      }
      case "ui":
        if (name.startsWith("move-")) return moveFrameSources(project, key);
        if (name.startsWith("leader-")) return [28, 38, 0].map((index) => archive("a/0/3/9")[index]);
        if (name === "dex-tab.png") return [14, 2, 30, 41].map((index) => archive("a/0/7/0")[index]);
        return []; // settings and marks are drawn in code
      default:
        throw new Error(`Unknown image ${key}`);
    }
  }

  return async (key: string) => {
    // Hash shared binary inputs once, preserving their positions in the structured data.
    const members: Promise<string>[] = [];
    const data = JSON.stringify([RENDER_VERSION, project.session.baseVersion, key, await inputs(key)], (_, value) => {
      if (!(value instanceof Uint8Array)) return value;
      let hash = hashes.get(value);
      if (!hash) hashes.set(value, hash = fingerprint(value));
      return members.push(hash);
    });
    return fingerprint(new TextEncoder().encode(JSON.stringify([data, await Promise.all(members)])));
  };
}

/** Match the field renderer's camera fallback and read the raw region members only once. */
function snapshotCameras(project: ProjectState) {
  const rom = new NintendoDSRom(project.originalRomBytes!, { fileData: "view" });
  function archive(path: string): Uint8Array[] {
    try {
      return new NARC(getRomFileBytes(project, rom, rom.fileId(path)), { fileData: "view" }).files;
    } catch {
      return [];
    }
  }
  const presets = archive("a/0/5/9")[0];
  const shadow = archive("a/0/7/4")[47];
  const bindings = new Map<number, Uint8Array>();
  let bounds: Uint8Array[] = [];
  if (project.session.baseVersion === "W2" && project.romInfo.idCode === "IRDO") {
    try {
      const regions = archive("a/1/5/6");
      for (const binding of readFieldCameraBindings(project.arm9, rom.arm9RamAddress, regions)) {
        bindings.set(binding.zoneId, regions[binding.memberId]);
      }
      bounds = archive("a/1/0/9");
    } catch {
      // Unsupported camera tables use the preset alone.
    }
  }
  return (id: number, preset: number, boundary: number) =>
    [presets?.subarray(preset * 44, (preset + 1) * 44), bindings.get(id), bounds[boundary], shadow];
}
