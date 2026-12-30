import { equalBytes, readU32 } from "../nds/binary";
import { readGen5MapBin } from "./gen5MapImportFormats";
import { readNitroResources, type Map3dSceneData } from "./map3dModel";
import { BRUSH_ORIGINALS, countedAs, emptyBrushStroke, redoBrushStroke, undoBrushStroke, type BrushStroke, type BrushStrokeKind } from "./mapBrushStroke";
import { mapContainerStats } from "./mapOptimization";
import { ensure } from "./nitroResourceWriter";
import { materializeMaps } from "./projectMaterialize";
import type { ProjectState } from "./projectStore";

// A stroke tracks one brush's saved tiles. Whole-map replacements must
// also clear and restore saved tiles for every other brush on this entry.
const [wholeMapField, ...FIELDS] = BRUSH_ORIGINALS;
export { wholeMapField };

type Saved = Partial<Record<typeof FIELDS[number], unknown>>;
export type WholeMapStroke<Action extends string> = BrushStroke<Action, "missing-map" | "outside-map", unknown> & {
  /** What the brushes had saved for each chunk, which no longer applies. */
  saved: { id: number; fields: Saved }[];
};

export function savedMapOriginals(project: ProjectState, id: number) {
  const fields: Saved = {};
  for (const field of FIELDS) if (project[field]?.[id]) fields[field] = project[field][id];
  return { id, fields };
}

export const wholeMapOriginals: BrushStrokeKind<WholeMapStroke<string>>["extra"] = {
  what: "The brushes' saved tiles",
  matches: (project, { saved }, side) => saved.every(({ id, fields }) => FIELDS.every(field => project[field]?.[id] === (side === "after" ? undefined : fields[field]))),
  write(project, { saved }, undo) {
    for (const { id, fields } of saved) for (const [field, value] of Object.entries(fields)) {
      const next: Record<number, unknown> = { ...project[field as typeof FIELDS[number]] };
      if (undo) next[id] = value;
      else delete next[id];
      Object.assign(project, { [field]: Object.keys(next).length ? next : undefined });
    }
  },
};

const IMPORT: BrushStrokeKind<WholeMapStroke<"import">> = {
  originals: wholeMapField,
  thing: "map BIN",
  counted: countedAs("map"),
  actions: { import: { done: "Imported", label: "Import map BIN" } },
  extra: wholeMapOriginals,
};

/** A BIN is the full, editable NARC member, including any pending Overworld tile edits. */
export function exportMapBin(project: ProjectState, id: number) {
  ensure(project.session.baseRom === "BW" || project.session.baseRom === "BW2", "Choose a Gen 5 project.");
  const maps = project.narcs.maps;
  ensure(maps && Number.isSafeInteger(id) && maps.rawFiles[id]?.length, "Choose a loaded map.");
  materializeMaps(maps, id);
  return maps.rawFiles[id].slice();
}

/** Replace exactly one native member, preserving every reference to it. */
export function prepareMapBinImport(project: ProjectState, scene: Map3dSceneData, id: number, input: Uint8Array) {
  const chunk = scene.chunks.find(c => c.chunkId === id);
  ensure(chunk, "Choose a map from the loaded area.");
  const before = exportMapBin(project, id), after = input.slice();
  if (equalBytes(before, after)) return;
  const { files, placements } = readGen5MapBin(after);
  const stats = mapContainerStats(id, after, chunk.budget);
  ensure(readNitroResources(files[0]).models.length === 1, "Choose a BIN containing one terrain model.");
  ensure(stats.polygons <= 2048 && stats.vertices <= 6144, "This map exceeds the DS geometry budget.");
  ensure(!chunk.budget || stats.size <= chunk.budget.limit, `Map ${id} needs ${stats.size} bytes at export. Its limit is ${chunk.budget?.limit} bytes.`);
  const table = files[placements], count = readU32(table, 0);
  for (let i = 0; i < count; i++) {
    const uid = table[18 + i * 16] * 256 + table[19 + i * 16];
    ensure(uid < 512 && scene.buildingModels?.some(model => model.uid === uid), `Building ${uid} is missing from bundle ${scene.buildingsId}. Import its resources first.`);
  }
  const stroke: WholeMapStroke<"import"> = {
    ...emptyBrushStroke("import"), count: 1, saved: [savedMapOriginals(project, id)],
    maps: [{ id, before, after, originalsBefore: project[wholeMapField]?.[id] }],
  };
  return {
    stats,
    apply() { materializeMaps(project.narcs.maps!, id); redoBrushStroke(project, IMPORT, stroke); },
    undo() { materializeMaps(project.narcs.maps!, id); undoBrushStroke(project, IMPORT, stroke); },
  };
}
