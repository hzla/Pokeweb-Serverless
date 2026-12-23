import layout from "../assets/data/pmcEffectsHeap.json";
import { readU32, writeU32 } from "../nds/binary";
import { sha256Hex } from "../nds/sha256";
import { parseRpm, writeThumbBranchLink } from "./rpm";

export const EFFECT_HEAP_PATHS = new Set(["patches/AbilityEffects.dll", "patches/ItemEffects.dll", "patches/MoveEffects.dll"]);
const offset = 0x2000;
const code = Uint8Array.from(layout.code.match(/../g)!, value => parseInt(value, 16));
// Offsets include the 32-byte RPM header. The two virtual calls have the
// same encoding but dispatch through different objects (heap vs manager).
const hooks = [
  [0x09c, 0xfd0af000, layout.readImage],
  [0x12b6, 0xfc24f7ff, layout.prepareImage],
  [0x12e0, 0x4798691b, layout.rejectImage],
  [0x1312, 0x479868db, layout.fixImage],
  [0x14fe, 0x479868db, layout.freeImage],
] as const;

// FS_ConvertPathToFileID, GFL_HeapAllocateCore and GFL_HeapFreeCore.
// All three White 2 entries are 0x2c bytes after their Black 2 counterparts.
const services = [
  [0x02070cc8, 0x4c, "832c277bdeafc8d5f97ea753ca633c0db3eab77a23e77074ced6d00b611ad750",
    "832c277bdeafc8d5f97ea753ca633c0db3eab77a23e77074ced6d00b611ad750"],
  [0x02039d9c, 0x90, "8d7fc2d71f02c75eb7fdc4c10a8f07a08405eeec18aa949c9b22d03e592e93e2",
    "f903d371c8d359afe7af1c0f40e8314d6721eb23949c011772ded68495a0b254"],
  [0x02039e2c, 0x84, "9ca9f70c80a7d0efd1abbd696d878dcce8621afc688747d64e2afe67c8f5ba4b",
    "eb683728865be49e09d562aa9b47bf177385a9747535d03ede0ad9a65b2b7cd5"],
] as const;

export function validateEffectsHeapArm9(id: string, revision: number, ram: number, arm9: Uint8Array) {
  if ((id !== "IREO" && id !== "IRDO") || revision !== 0 || ram !== 0x02004000)
    throw Error("Game heap effects require US Black 2 or White 2 revision 0.");
  for (const [address, size, black, white] of services) {
    const start = address - ram + (id === "IRDO" ? 44 : 0);
    if (sha256Hex(arm9.subarray(start, start + size)) !== (id === "IRDO" ? white : black))
      throw Error("Unrecognized game heap or file services. Cannot move effect DLLs.");
  }
}

function payload(base: number, id: string) {
  const data = new Uint8Array(layout.end);
  data.set(code);
  for (const at of layout.relocations) writeU32(data, at, readU32(data, at) + base + offset);
  services.forEach(([address], i) => writeU32(data, layout.services + i * 4, address + (id === "IRDO" ? 44 : 0) + 1));
  writeU32(data, layout.services + 12, base + 0xb03); // Allocator::ReallocStatic
  return data;
}

function branch(at: number, target: number) {
  const bytes = new Uint8Array(4);
  writeThumbBranchLink(bytes, 0, at, offset + target + 1);
  return readU32(bytes, 0);
}

export function hasEffectsHeap(image: Uint8Array, base: number, id: string) {
  return image.length >= offset + layout.end && (id === "IREO" || id === "IRDO") &&
    hooks.every(([at, , target]) => readU32(image, at) === branch(at, target)) &&
    payload(base, id).every((byte, i) => image[offset + i] === byte);
}

export function patchEffectsHeap(image: Uint8Array, base: number, id: string) {
  if (image.length < offset + layout.end || readU32(image, 4) > offset ||
      hooks.some(([at, original]) => readU32(image, at) !== original) ||
      image.subarray(offset, offset + layout.end).some(Boolean))
    throw Error("The PMC effect allocation hooks or their storage have changed.");
  const next = image.slice();
  for (const [at, , target] of hooks) writeU32(next, at, branch(at, target));
  next.set(payload(base, id), offset);
  return next;
}

export function assertEffectsHeapDllCompatible(bytes: Uint8Array, path: string, base: number, id: string) {
  const dll = parseRpm(bytes, { allowedMagics: ["DLXF"] });
  const key = path === "patches/AbilityEffects.dll" ? "PokewebAbilityEffects" :
    path === "patches/ItemEffects.dll" ? "PokewebItemEffects" :
    path === "patches/MoveEffects.dll" ? "PokewebMoveRecipes" : undefined;
  if (key && !dll.metadata[key]) throw Error(`Unrecognized effect module: ${path}.`);
  for (const { target, sourceSymbolIndex } of dll.relocations) {
    if (!["344", "0", "ARM9"].includes(target.module)) continue;
    const start = target.address & ~1;
    const length = target.type === "FULL_COPY" ? dll.symbols[sourceSymbolIndex]?.size ?? 0
      : ["OFFSET", "OFFSET_REL31", "THUMB_BRANCH_LINK", "ARM_BRANCH_LINK"].includes(target.type) ? 4 : 16;
    const overlaps = (at: number, size: number) => start < at + size && start + length > at;
    if (!length || overlaps(base + offset, layout.end) || hooks.some(([at]) => overlaps(base + at, 4)) ||
        overlaps(base + 0xb02, 24) || services.some(([at, size]) => overlaps(at + (id === "IRDO" ? 44 : 0), size)))
      throw Error(`Effect heap hooks conflict with ${path}.`);
  }
}
