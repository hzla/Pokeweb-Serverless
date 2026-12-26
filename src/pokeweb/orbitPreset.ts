import { createOrbitEmitter } from "./guidedParticles";
import { requireAnimationAccess } from "./aiFeatureAccess";
import { moveAnimationScriptCommandLines, parseMoveAnimationScript } from "./moveAnimationModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive, type SpaArchive } from "./nitroSpa";

export type OrbitTarget = "ATTACKER" | "DEFENDER";

export async function loadOrbitPreset(): Promise<SpaArchive> {
  requireAnimationAccess();
  const res = await fetch(new URL("../assets/codeinjection/orbit.spa", import.meta.url));
  if (!res.ok) throw new Error("Could not load the Orbit preset.");
  return parseSpaArchive(new Uint8Array(await res.arrayBuffer()));
}

/** Append only the brush. Existing native emitter and texture indices remain stable. */
export function appendOrbit(archive: SpaArchive, preset: SpaArchive) {
  const source = preset.resources[0];
  const brush = preset.textures[source.textureIndex];
  const raw = brush.rawBytes!;
  const match = archive.textures.find(t => !t.sourceChanged && t.rawBytes?.length === raw.length && t.rawBytes.every((b, i) => b === raw[i]));
  const emitter = createOrbitEmitter(source);
  emitter.textureIndex = match?.index ?? archive.textures.length;
  emitter.index = archive.resources.length;
  if (emitter.textureIndex > 255) throw new Error("No texture slot available for Orbit.");
  const textures = match ? archive.textures : [...archive.textures, { ...brush, index: emitter.textureIndex }];
  const resources = [...archive.resources, emitter];
  const bytes = serializeSpaArchive({ ...archive, textures, resources });
  if (getGen5BattleSpaWorkspaceBytes(bytes) > 18432) throw new Error("This SPA has no room for Orbit.");
  Object.assign(archive, { textures, resources, textureCount: textures.length, resourceCount: resources.length });
  return emitter;
}

export function emitOrbit(spa: number, index: number, target: OrbitTarget) {
  return `Emit ${spa}, ${index}, ${target}, NONE, 0, 0, 0, 1x, 1x, 1x, 1x`;
}

/** Insert without rewriting other commands, comments or alternate script bodies. */
export function insertOrbit(script: string, spa: number, index: number, target: OrbitTarget) {
  const parsed = parseMoveAnimationScript(script);
  const loads = [...parsed.scripts.values()].flat().filter(c => c.name === "LoadSPA" && c.params[0] === spa);
  const load = loads[0];
  const line = load?.index !== undefined && moveAnimationScriptCommandLines(script).get(load.label)?.[load.index];
  if (!line || loads.length !== 1) throw new Error("Choose the insertion point in Script. Add " + emitOrbit(spa, index, target));
  const lines = script.split(/\r?\n/u);
  const indent = lines[line-1].match(/^\s*/u)?.[0] ?? "";
  lines.splice(line, 0, indent + emitOrbit(spa, index, target));
  return lines.join(script.includes("\r\n") ? "\r\n" : "\n");
}
