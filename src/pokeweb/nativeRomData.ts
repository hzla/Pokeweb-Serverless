import { readU32 } from "../nds/binary";
import type { NintendoDSRom } from "../nds/rom";
import type { ProjectState } from "./projectStore";

export function readOptionalNativeData<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    // A native feature can be unavailable on a ROM with otherwise readable archives.
    return undefined;
  }
}

export function hydrateReadableOverlays(project: ProjectState, rom: NintendoDSRom, ids: Iterable<number>): void {
  const missingIds = [...new Set(ids)].filter((id) => !project.overlays[id]?.length);
  if (!missingIds.length) return;
  const store = (overlays: ReturnType<NintendoDSRom["loadArm9Overlays"]> | undefined) => {
    for (const [id, overlay] of overlays ?? []) {
      if (!overlay.compressed || overlay.data.length === overlay.ramSize) project.overlays[id] = overlay.data;
    }
  };
  const loaded = readOptionalNativeData(() => rom.loadArm9Overlays(missingIds));
  if (loaded) store(loaded);
  else for (const id of missingIds) store(readOptionalNativeData(() => rom.loadArm9Overlays([id])));
}

export function overlayRamAddress(table: Uint8Array, id: number): number | undefined {
  for (let row = 0; row + 32 <= table.length; row += 32) {
    if (readU32(table, row) === id) return readU32(table, row + 4);
  }
  return undefined;
}

type TablePointerPattern = {
  prefix: readonly number[];
  suffix: readonly number[];
  secondPrefix: readonly number[];
  distance: number;
};

/** Distinguish missing code signatures from recognized readers with inconsistent targets. */
export function findPairedTablePointer(bytes: Uint8Array, ramAddress: number, pattern: TablePointerPattern, valid: (offset: number, literalOffset: number) => boolean): { offset?: number } | undefined {
  const matches = (start: number, code: readonly number[]) => code.every((byte, index) => bytes[start + index] === byte);
  let target: number | undefined;
  for (let start = bytes.indexOf(pattern.prefix[0]); start >= 0; start = bytes.indexOf(pattern.prefix[0], start + 1)) {
    const at = start + pattern.prefix.length;
    const second = at + pattern.distance;
    if (second + 4 > bytes.length) break;
    if ((at + ramAddress) % 4 || !matches(start, pattern.prefix) || !matches(at + 4, pattern.suffix) ||
        !matches(second - pattern.secondPrefix.length, pattern.secondPrefix)) continue;
    const pointer = readU32(bytes, at);
    const offset = pointer - ramAddress;
    if (readU32(bytes, second) !== pointer || !valid(offset, at)) return {};
    if (target !== undefined && target !== offset) return {};
    target = offset;
  }
  return target === undefined ? undefined : { offset: target };
}
