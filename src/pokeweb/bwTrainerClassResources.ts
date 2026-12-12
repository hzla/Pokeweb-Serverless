import { readU32 } from "../nds/binary";

const ARM9_LOAD_ADDRESS = 0x02004000;
const FRONT_SPRITES = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
  24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 40,
  47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70,
  71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 71, 4, 70, 74,
  75, 69, 42, 41, 91, 40, 92, 93, 94, 0,
];
export const BW_TRAINER_CLASS_RESOURCE_COUNT = FRONT_SPRITES.length;

const FEMALE_CLASSES = new Set([
  1, 3, 5, 6, 9, 13, 14, 16, 18, 19, 21, 23, 25, 28, 34, 36, 38, 42, 46, 48, 49, 55, 60,
  62, 64, 65, 69, 71, 75, 77, 78, 81, 85, 87, 91, 94, 95, 98, 100, 104,
]);

type ClassTables = { frontSprites?: Uint8Array; sexes?: Uint8Array };
const tableCache = new WeakMap<Uint8Array, ClassTables>();

export function bwTrainerClassFrontSprite(arm9: Uint8Array | undefined, classId: number): number {
  return classTables(arm9).frontSprites?.[classId] ?? FRONT_SPRITES[classId] ?? 0;
}

export function bwTrainerClassIsFemale(arm9: Uint8Array | undefined, classId: number): boolean {
  const sex = classTables(arm9).sexes?.[classId];
  return sex === undefined ? FEMALE_CLASSES.has(classId) : sex === 1;
}

function classTables(arm9: Uint8Array | undefined): ClassTables {
  if (!arm9) return {};
  const cached = tableCache.get(arm9);
  if (cached) return cached;
  const tables: ClassTables = {};
  for (let offset = 0; offset + 20 <= arm9.length; offset += 4) {
    const first = readU32(arm9, offset);
    // Front sprite lookup checks the class range, reads one byte, and multiplies by eight files.
    if (!tables.frontSprites && first === 0xd9012869 && readU32(arm9, offset + 4) === 0xe0012000
      && readU32(arm9, offset + 8) === 0x5c084901 && readU32(arm9, offset + 12) === 0x477000c0) {
      tables.frontSprites = tableAt(arm9, offset + 16);
    }
    // The sex getter reads one byte. The following special-class lookup distinguishes it.
    if (!tables.sexes && first === 0x5c084901 && readU32(arm9, offset + 4) === 0x46c04770
      && readU32(arm9, offset + 12) === 0x23004a07 && readU32(arm9, offset + 16) === 0x18510059) {
      tables.sexes = tableAt(arm9, offset + 8);
    }
    if (tables.frontSprites && tables.sexes) break;
  }
  tableCache.set(arm9, tables);
  return tables;
}

function tableAt(arm9: Uint8Array, literalOffset: number): Uint8Array | undefined {
  const start = readU32(arm9, literalOffset) - ARM9_LOAD_ADDRESS;
  const end = start + BW_TRAINER_CLASS_RESOURCE_COUNT;
  return start >= 0 && end <= arm9.length ? arm9.subarray(start, end) : undefined;
}
