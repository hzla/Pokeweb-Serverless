import catalog from "../assets/data/bw2ScriptNames.json";
import { sha256Hex } from "../nds/sha256";
import type { Bw2ScriptNames } from "./bw2ScriptCompiler/semanticNames";
import { compileBw2Script, bw2ScriptBytesEqual } from "./bw2ScriptCompiler";
import { BW2_ROUTINE_FINGERPRINT_VERSION, bw2RoutineFingerprints } from "./bw2ScriptSummaryFingerprint";
import { WHITE2_SCRIPT_SUMMARIES } from "./bw2ScriptSummaries";
import type { ProjectState } from "./projectStore";

type Member = Bw2ScriptNames & { sha256: string };
const members: Record<number, Member> = catalog;

/** A slot can be reused by any routine in a member. Only an exact match
 * gets file-wide work and flag names. On a hack, match individual blocks
 * by their entire local dependency graph, never by the old byte offsets. */
export function vanillaScriptNames(project: Pick<ProjectState, "session" | "romInfo">, file: number,
  bytes: Uint8Array, overlayId?: number, decodedSource?: string): Bw2ScriptNames | undefined {
  const { session, romInfo } = project;
  if (session.baseRom !== "BW2" || session.generation === "gen4" ||
    !(session.baseVersion === "W2" && romInfo?.idCode === "IRDO" || session.baseVersion === "B2" && romInfo?.idCode === "IREO")) return;
  const names = members[file], original = WHITE2_SCRIPT_SUMMARIES.files[file];
  if (!names || !original || names.sha256 !== original.sha256) return;
  const variant = original.variants.find(v => v.overlay === (overlayId ?? null));
  if (!variant) return;
  if (bytes.length === original.byteLength && sha256Hex(bytes) === names.sha256) return names;
  if (!decodedSource || !(names.helpers || names.movements) || variant.fingerprintVersion !== BW2_ROUTINE_FINGERPRINT_VERSION) return;

  const compiled = compileBw2Script(decodedSource);
  if (compiled.overlayId !== overlayId || !bw2ScriptBytesEqual(bytes, compiled.bytes)) return;
  const current = bw2RoutineFingerprints(compiled);
  const helpers: Record<number, string> = {}, movements: Record<number, string> = {};
  const unique = new Map<string, number | undefined>();
  for (const [offset, key] of current) unique.set(key, unique.has(key) ? undefined : offset);
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const { fingerprint } of variant.routines) {
    if (!fingerprint) continue;
    if (seen.has(fingerprint)) duplicates.add(fingerprint);
    seen.add(fingerprint);
  }
  for (const { offset, kind, fingerprint } of variant.routines) {
    if (!fingerprint || duplicates.has(fingerprint)) continue;
    const target = unique.get(fingerprint);
    if (target === undefined) continue;
    if (kind === "helper" && names.helpers?.[offset]) helpers[target] = names.helpers[offset];
    if (kind === "movement" && names.movements?.[offset]) movements[target] = names.movements[offset];
  }
  if (Object.keys(helpers).length || Object.keys(movements).length) return { helpers, movements };
}
