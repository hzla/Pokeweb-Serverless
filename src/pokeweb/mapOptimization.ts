import { packTreeCommands } from "./mapTreeDisplayList";
import type { MapBudget } from "./mapBudget";
import { readAscii, readU16, readU32 } from "../nds/binary";
import { equalMapBytes, hasGen5MapBinSignature } from "./gen5MapImportFormats";
import { extractGameFreakContainer, packGameFreakContainer } from "./map3dModel";
import { decodeFaces, encodeFaceCommands, isBrushShape } from "./mapBrushGeometry";
import { packCommands, packGrassCommands, readCommands } from "./mapDisplayList";
import { isMapGrassSurface, terrainModelLayout, writeTerrainModel } from "./mapGrassGeometry";

function generatedShape(name: string) {
  return isBrushShape(name) || (name.startsWith("pw") && isMapGrassSurface(name)) || /^base\d*_/.test(name);
}

// Native erasure kept the original shape name. Only recognize the old writer's
// exact independent-face packets, never re-triangulate native strips or fans.
function legacyList(list: Uint8Array, scale: number, name: string) {
  const tagged = generatedShape(name);
  try {
    if (!tagged && (list.length < 80 || list[0] !== 0x40 || !list.subarray(1, 4).includes(0x23))) return;
    const commands = readCommands(list, "Unsupported map commands");
    if (/^t[12]_/.test(name)) {
      if (commands[0]?.op !== 0x22) return;
      const next = packTreeCommands(commands);
      return next.length < list.length ? next : undefined;
    }
    if (!commands.some(c => c.op === 0x23)) return;
    if (!tagged && (commands.some(c => c.op >= 0x24 && c.op <= 0x28)
      || !equalMapBytes(list, packCommands(encodeFaceCommands(decodeFaces(list, scale), scale, "map optimizer"))))) return;
    const next = packGrassCommands(commands);
    if (next.length < list.length) return next;
  } catch { /* Preserve unfamiliar command layouts verbatim. */ }
}

/** Pure export projection, also used by the live meter. Leave originals and undo snapshots intact. */
export function optimizeMapChunk(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 20 || !hasGen5MapBinSignature(bytes)) return bytes;
  const count = readU16(bytes, 2), start = readU32(bytes, 4), end = readU32(bytes, 8);
  if (count < 3 || count > 64 || start !== 8 + count * 4 || end < start + 20 || end > bytes.length || readU32(bytes, start - 4) !== bytes.length) return bytes;
  const model = new Uint8Array(bytes.buffer, bytes.byteOffset + start, end - start);
  if (readAscii(model, 0, 4) !== "BMD0" || readU32(model, 8) !== model.length) return bytes;
  try {
    const layout = terrainModelLayout(model);
    const replacements = layout.shapes.map(shape => legacyList(shape.list, layout.scale, shape.name));
    if (!replacements.some(Boolean)) return bytes;
    const delta = { vertices: 0, polygons: 0, quads: 0 };
    // Require the Pokeweb writer's layout as well. No normalization of opaque
    // padding, native dictionaries, extra blocks or nonstandard offsets.
    if (!equalMapBytes(model, writeTerrainModel(model, layout, layout.sbc, delta))) return bytes;
    layout.shapes.forEach((shape, index) => { shape.list = replacements[index] ?? shape.list; });
    const { signature, files } = extractGameFreakContainer(bytes);
    files[0] = writeTerrainModel(model, layout, layout.sbc, delta);
    if (files[0].length < model.length) return packGameFreakContainer(signature, files);
  } catch { /* Unsupported terrain remains usable as-is. */ }
  return bytes;
}

export function mapContainerStats(id: number, bytes: Uint8Array, budget?: MapBudget) {
  const exported = optimizeMapChunk(bytes);
  const bmd = readU32(exported, 4), mdl = bmd + readU32(exported, bmd + 16);
  const model = mdl + readU32(exported, mdl + 28);
  return { id, size: exported.length, original: bytes.length, budget, polygons: readU16(exported, model + 38), vertices: readU16(exported, model + 36) };
}
