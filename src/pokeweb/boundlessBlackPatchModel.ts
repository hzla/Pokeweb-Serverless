import { align, readU32, writeU32 } from "../nds/binary";
import { compressCode, decompressCodeWithKnownSize } from "../nds/codeCompression";
import type { NintendoDSRom } from "../nds/rom";
import { sha256Hex } from "../nds/sha256";
import {
  BOUNDLESS_ARM9, BOUNDLESS_BLACK_PATCHES, boundlessBlackPatchRows, type BoundlessBlackPatch,
} from "./boundlessBlack";
import type { ProjectState } from "./projectStore";

type Edit = [module: "arm9" | number, offset: number, original: number, replacement: number];

// Released Party payload hashes and their exact overlay writes, for upgrades.
const LEGACY_PARTY_EDITS: Record<string, Edit[]> = {
  "921b3fa47d0131e37da690dc0fd148fdde6895cd9339a24f4dc7b6bb00f3d67e": [
    [12, 46138, 4197185241, 4272681174],
    [165, 62, 4171493376, 4166906010],
    [165, 112, 4187680768, 4167233689],
    [165, 372, 4186763264, 4218613913],
    [165, 1280, 4261605377, 4199084185],
    [165, 6158, 4212649988, 4269666455],
    [165, 6656, 4179816451, 4173394071],
    [12, 116708, 34978253, 35858241],
    [12, 116972, 34980773, 35858269],
  ],
  "a8acd103b63cfe495923d9e081f728725de66adfdaf443e4bc567e43286c1ead": [
    [12, 46138, 4197185241, 4278448342],
    [165, 62, 4171493376, 4291948697],
    [165, 112, 4187680768, 4183224473],
    [165, 372, 4186763264, 4211142809],
    [165, 1280, 4261605377, 4190433433],
    [165, 6158, 4212649988, 4263506071],
    [165, 6656, 4179816451, 4182044823],
    [165, 17446, 4228247552, 4229951636],
    [12, 116708, 34978253, 35858677],
    [12, 116972, 34980773, 35858705],
  ],
};

function legacyPartyEdits(code: Uint8Array | undefined): Edit[] | undefined {
  return code && LEGACY_PARTY_EDITS[sha256Hex(code)];
}

export function canUpdateBoundlessBlackParty(code: Uint8Array | undefined): boolean {
  return legacyPartyEdits(code) !== undefined;
}

export function setBoundlessBlackPatch(project: ProjectState, id: BoundlessBlackPatch, queued: boolean): void {
  if (project.session.romProfile !== "boundlessBlack") throw new Error("Load a supported Boundless Black ROM.");
  const installed = boundlessBlackPatchRows(project.arm9)?.get(id);
  if (installed && (id !== "party" || !canUpdateBoundlessBlackParty(installed.code))) return;
  const pending = new Set(project.session.pendingBoundlessBlackPatches ?? []);
  if (queued) pending.add(id);
  else pending.delete(id);
  if (pending.size) project.session.pendingBoundlessBlackPatches = [...pending];
  else delete project.session.pendingBoundlessBlackPatches;
}

type Recipe = { code: string; bss: number; edits: Edit[]; archive: string };
type Bundle = {
  overlays: Partial<Record<number, { row: number[]; sha256: string }>>;
  patches: Record<BoundlessBlackPatch, Recipe>;
};

const decode = (base64: string) => Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0));

export async function prepareBoundlessBlackPatches(
  rom: NintendoDSRom, arm9: Uint8Array, pending: readonly BoundlessBlackPatch[],
) {
  const installed = boundlessBlackPatchRows(arm9);
  if (!installed) throw new Error("Unrecognized Boundless Black ARM9 autoload table.");
  const legacyParty = legacyPartyEdits(installed.get("party")?.code);
  const requested = [...new Set(pending)].filter((id) => !installed.has(id) || (id === "party" && legacyParty));
  if (!requested.length) return undefined;
  const [{ default: bundle }, { originalGraphics, packNativeGraphics, spriteBudget }, { NARC, replaceNarcMembers }] =
    await Promise.all([
      import("../assets/codeinjection/boundlessBlackQuickActions.json") as unknown as Promise<{ default: Bundle }>,
      import("../cgearButtons/nativeGraphics"),
      import("../nds/narc"),
    ]);
  if (requested.some((id) => !Object.hasOwn(bundle.patches, id))) throw new Error("Unknown Boundless Black patch.");

  const sourceTable = rom.arm9OverlayTable;
  const overlayTable = sourceTable.slice();
  const files = new Map<number, Uint8Array>();
  const additions = new Map<string, Uint8Array>();
  const edits = requested.flatMap((id) => bundle.patches[id].edits);
  const installedEdits = [...installed.keys()].flatMap((id) =>
    id === "party" && legacyParty ? legacyParty : bundle.patches[id].edits,
  );
  const modules = new Set(edits.flatMap(([module]) => module === "arm9" ? [] : [module]));
  for (const module of modules) {
    const reference = bundle.overlays[module];
    if (!reference) throw new Error(`Unsupported Boundless Black overlay ${module}.`);
    const rowAt = module * 32;
    const fileId = reference.row[6], size = reference.row[2];
    const bytes = rom.files[fileId];
    const flags = readU32(sourceTable, rowAt + 28);
    const originalFlags = reference.row[7];
    const previouslyPatched = installedEdits.filter(([segment]) => segment === module);
    if (!bytes || !reference.row.slice(0, 7).every((word, i) => readU32(sourceTable, rowAt + i * 4) === word) ||
        flags !== (previouslyPatched.length ? originalFlags & 0xfe000000 : originalFlags)) {
      throw new Error(`Unexpected Boundless Black overlay ${module} table entry.`);
    }
    const original = flags & 0x01000000 ? decompressCodeWithKnownSize(bytes, size) : bytes.slice();
    const patched = original.slice();
    for (const [, offset, before, after] of previouslyPatched) {
      if (readU32(original, offset) !== after) throw new Error(`Unrecognized installed patch in overlay ${module}.`);
      writeU32(original, offset, before);
    }
    if (original.length !== size || sha256Hex(original) !== reference.sha256) {
      throw new Error(`Boundless Black overlay ${module} differs from the supported revision.`);
    }
    for (const [segment, offset, , after] of edits) if (segment === module) writeU32(patched, offset, after);
    writeU32(overlayTable, rowAt + 28, originalFlags & 0xfe000000);
    files.set(fileId, patched);
  }

  if (requested.includes("gear")) {
    const id = rom.fileId("a/2/8/7");
    const native = new NARC(rom.files[id]);
    const packed = packNativeGraphics(originalGraphics(native));
    spriteBudget(packed, native, 6);
    files.set(id, replaceNarcMembers(rom.files[id], new Map([[16, packed.files[0]], [17, packed.files[1]]])));
  }

  const { autoload, base, params, nativeRowsSize, arenaLow } = BOUNDLESS_ARM9;
  const originalTable = readU32(arm9, params) - base;
  const payloads = new Map(installed);
  for (const id of requested) {
    const recipe = bundle.patches[id];
    payloads.set(id, { code: decode(recipe.code), bss: recipe.bss });
    if (!installed.has(id)) additions.set(BOUNDLESS_BLACK_PATCHES[id].path, decode(recipe.archive));
  }
  const table = autoload + [...payloads.values()].reduce((sum, payload) => sum + payload.code.length, 0);
  const expanded = new Uint8Array(table + nativeRowsSize + payloads.size * 16);
  expanded.set(arm9.subarray(0, autoload));
  expanded.set(arm9.subarray(originalTable, originalTable + nativeRowsSize), table);
  let codeAt = autoload, rowAt = table + nativeRowsSize;
  for (const [id, { code, bss }] of payloads) {
    const { start, limit } = BOUNDLESS_BLACK_PATCHES[id];
    if (start + code.length + bss > limit) throw new Error("The Boundless Black patch exceeds its reserved RAM.");
    expanded.set(code, codeAt);
    writeU32(expanded, rowAt, start);
    writeU32(expanded, rowAt + 4, code.length);
    writeU32(expanded, rowAt + 12, bss);
    if (id === "party") writeU32(expanded, arenaLow, align(start + code.length + bss, 32));
    codeAt += code.length;
    rowAt += 16;
  }
  for (const [segment, offset, before, after] of edits) {
    if (segment !== "arm9") continue;
    if (readU32(expanded, offset) !== before) throw new Error("Unexpected Boundless Black C-Gear callback.");
    writeU32(expanded, offset, after);
  }
  writeU32(expanded, params, base + table);
  writeU32(expanded, params + 4, base + expanded.length);
  const compressed = compressCode(expanded, { isArm9: true });
  writeU32(compressed, params + 0x14, base + compressed.length);
  return { arm9: compressed, overlayTable, files, additions };
}
