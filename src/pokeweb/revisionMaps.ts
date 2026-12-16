import { equalBytes, readU16, readU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import type { NintendoDSRom } from "../nds/rom";
import { BW_MESSAGE_BANKS, BW2_MESSAGE_BANKS } from "./constants";
import { getNarcFormats } from "./formats";
import { GEN5_MATRIX_EMPTY, parseGen5MatrixFile } from "./gen5MatrixModel";
import { GEN5_PERMISSION_FLAGS } from "./gen5PermissionModel";
import { gen5TileClassName } from "./gen5TileClasses";
import { getHeaderPackedValue, HEADER_FIELD_LABELS, HEADER_PACKED_FIELDS, readGen5HeaderRow, type HeaderRow } from "./headerModel";
import { extractGameFreakContainer, parseAreaHeader, parseChunkBuildings, parseVMapTerrain } from "./map3dModel";
import { readOptionalNativeData } from "./nativeRomData";
import type { RevisionChange } from "./revisionChanges";
import { cleanDisplayText, decodeGen5TextBank } from "./text";

type Value = number | string | boolean;
function change(rows: string[], field: string, before: Value, after: Value) {
  if (before !== after) rows.push(`${field} changed from ${before} to ${after}`);
}

function locationNames(rom: NintendoDSRom, bw2: boolean): string[] {
  const bank = (bw2 ? BW2_MESSAGE_BANKS : BW_MESSAGE_BANKS).find(([, name]) => name === "locations")?.[0];
  if (typeof bank !== "number") return [];
  const messages = new NARC(rom.getFileByName("a/0/0/2"), { fileData: "view" });
  return decodeGen5TextBank(messages.files[bank]).map(entry => cleanDisplayText(entry[1]).slice(0, 100));
}

function headerChanges(a: HeaderRow, b: HeaderRow, bw2: boolean): string[] {
  const rows: string[] = [];
  for (const key of ["map_type", "unknown_1", "texture_id", "matrix_id", "script_id", "level_script_id", "text_bank_id",
    "music_spring_id", "music_summer_id", "music_fall_id", "music_winter_id", "overworlds_id", "parent_map_id",
    "place_name_id", "unknown_3", "name_icon_id", "difficulty_level_adjustment", "fly_x", "fly_y", "fly_z"]) {
    change(rows, HEADER_FIELD_LABELS[key], a[key], b[key]);
  }
  const mask = bw2 ? 0x1fff : 0xffff;
  const encounter = (row: HeaderRow) => {
    const id = Number(row.enc_data_id) & mask;
    return id === mask ? "none" : id;
  };
  change(rows, "Encounter Data ID", encounter(a), encounter(b));
  if (bw2) change(rows, "Funfest pattern", Number(a.enc_data_id) >>> 13, Number(b.enc_data_id) >>> 13);
  for (const [key, packed] of Object.entries(HEADER_PACKED_FIELDS)) {
    const left = getHeaderPackedValue(a, key), right = getHeaderPackedValue(b, key);
    for (const part of packed.parts) {
      const value = (bits: number) => (bits >>> part.offset) & ((1 << part.size) - 1);
      change(rows, part.label, value(left), value(right));
    }
  }
  return rows;
}

// The header NARC contains one table. Its row index is the in-game zone ID.
export function describeHeaders(a: Uint8Array, b: Uint8Array, rom: NintendoDSRom, bw2: boolean): RevisionChange[] {
  const format = getNarcFormats(bw2 ? "BW2" : "BW").headers!;
  const stride = format.reduce((n, [size]) => n + size, 0);
  if (a.length % stride || b.length % stride || Math.max(a.length, b.length) > stride * 65536)
    throw new Error("Invalid header table.");
  const names = readOptionalNativeData(() => locationNames(rom, bw2)) ?? [];
  const rows: RevisionChange[] = [];
  for (let offset = 0; offset < Math.max(a.length, b.length); offset += stride) {
    if (equalBytes(a.subarray(offset, offset + stride), b.subarray(offset, offset + stride))) continue;
    const id = offset / stride;
    const read = (bytes: Uint8Array) => offset < bytes.length ? readGen5HeaderRow(bytes, offset, format, id, names) : undefined;
    const old = read(a), next = read(b);
    const name = names[Number((next ?? old)!.place_name_id)];
    const subject = `Header ${id}${name ? " (" + name + ")" : ""}`;
    const changes = old && next ? headerChanges(old, next, bw2) : [next ? "added" : "removed"];
    for (const line of changes) rows.push({ domain: "headers", subject, text: `${subject} ${line}.` });
  }
  return rows;
}

export function describeMatrix(a: Uint8Array, b: Uint8Array): string[] {
  if ([a, b].some(bytes => readU16(bytes, 4) * readU16(bytes, 6) > 65536)) return [];
  const old = parseGen5MatrixFile(a), next = parseGen5MatrixFile(b);
  const rows: string[] = [];
  change(rows, "dimensions", `${old.width}×${old.height}`, `${next.width}×${next.height}`);
  change(rows, "header table", !!old.matrix_flags, !!next.matrix_flags);
  const value = (v: number) => v === GEN5_MATRIX_EMPTY ? "empty" : v;
  for (let y = 0; y < Math.min(old.height, next.height); y++) {
    for (let x = 0; x < Math.min(old.width, next.width); x++) {
      for (const key of ["map", "header"]) {
        if (key === "header" && !(old.matrix_flags && next.matrix_flags)) continue;
        change(rows, `cell (${x}, ${y}) ${key}`, value(old[`${key}_${y * old.width + x}`]), value(next[`${key}_${y * next.width + x}`]));
      }
    }
  }
  if (!equalBytes(a.subarray(a.length - old.footer_length), b.subarray(b.length - next.footer_length))) rows.push("footer changed");
  return rows;
}

function terrainChanges(a: Uint8Array, b: Uint8Array, layer: string): string[] {
  if ([a, b].some(bytes => readU16(bytes, 0) !== 32 || readU16(bytes, 2) !== 32)) return [`${layer} changed`];
  const left = parseVMapTerrain(a), right = parseVMapTerrain(b);
  const rows: string[] = [];
  const tile = (n: number) => {
    const name = gen5TileClassName(n);
    return name ? `${n} (${name})` : n;
  };
  const flags = (n: number) => GEN5_PERMISSION_FLAGS.filter(f => n & f.bit).map(f => f.label).join(", ") || "none";
  let count = 0;
  left.tiles.forEach((old, i) => {
    const next = right.tiles[i];
    if (equalBytes(a.subarray(4 + 8 * i, 12 + 8 * i), b.subarray(4 + 8 * i, 12 + 8 * i))) return;
    if (++count > 24) return;
    const cell = `${layer} tile (${i % 32}, ${Math.floor(i / 32)})`;
    change(rows, `${cell} class`, tile(old.tileClass), tile(next.tileClass));
    change(rows, `${cell} flags`, flags(old.flags), flags(next.flags));
    change(rows, `${cell} height type`, old.heightType, next.heightType);
    change(rows, `${cell} slope`, old.slope, next.slope);
    change(rows, `${cell} height data`, old.height, next.height);
  });
  if (count > 24) rows.splice(0, rows.length, `${layer} changed on ${count} tiles`);
  const gridEnd = 4 + left.tiles.length * 8;
  if (!equalBytes(a.subarray(gridEnd), b.subarray(gridEnd))) rows.push(`${layer} additional height data changed`);
  return rows;
}

function buildings(a: Uint8Array, b: Uint8Array): string[] {
  if ([a, b].some(bytes => bytes.length < 4 || readU32(bytes, 0) > 256)) return ["building placements changed"];
  const warnings: string[] = [];
  const left = parseChunkBuildings(a, warnings, 0), right = parseChunkBuildings(b, warnings, 0);
  if (warnings.length) return ["building placements changed"];
  if (left.length !== right.length) return [`building count changed from ${left.length} to ${right.length}`];
  const rows: string[] = [];
  left.forEach((old, i) => {
    const next = right[i];
    change(rows, `building ${i} model ID`, old.modelUid, next.modelUid);
    const position = (p: typeof old) => `(${p.x}, ${p.y}, ${p.z})`;
    change(rows, `building ${i} position`, position(old), position(next));
    change(rows, `building ${i} rotation`, old.rotationY, next.rotationY);
  });
  return rows.length ? rows : ["building placement data changed"];
}

const sectionCounts = new Map([["WB", 3], ["GC", 4], ["NG", 2], ["RD", 3]]);

export function describeMap(a: Uint8Array, b: Uint8Array): string[] {
  // Avoid classifying arbitrary or overlapping data as native sections.
  for (const data of [a, b]) {
    const count = readU16(data, 2);
    if (count < 2 || count > 4 || readU32(data, 4) < 8 + count * 4 ||
        readU32(data, 4 + count * 4) !== data.length) return [];
  }
  const left = extractGameFreakContainer(a), right = extractGameFreakContainer(b);
  const count = sectionCounts.get(left.signature);
  if (left.files.length !== count || right.files.length !== sectionCounts.get(right.signature)) return [];
  if (left.signature !== right.signature) return [`format changed from ${left.signature} to ${right.signature}`];
  const rows: string[] = [];
  for (let i = 0; i < count; i++) {
    const x = left.files[i], y = right.files[i];
    if (equalBytes(x, y)) continue;
    if (i === 0) rows.push("3D model changed");
    else if (i === count - 1) rows.push(...buildings(x, y));
    else if (left.signature === "RD") rows.push("terrain data changed");
    else rows.push(...terrainChanges(x, y, count === 4 ? `terrain layer ${i}` : "terrain"));
  }
  return rows;
}

export function describeAreas(a: Uint8Array, b: Uint8Array): RevisionChange[] {
  if (a.length % 10 || b.length % 10 || Math.max(a.length, b.length) > 65536 * 10) throw new Error("Invalid area table.");
  const rows: RevisionChange[] = [];
  for (let offset = 0; offset < Math.max(a.length, b.length); offset += 10) {
    if (equalBytes(a.subarray(offset, offset + 10), b.subarray(offset, offset + 10))) continue;
    const id = offset / 10, subject = `Map area ${id}`, changes: string[] = [];
    if (offset >= a.length || offset >= b.length) changes.push(offset >= a.length ? "added" : "removed");
    else {
      const old = parseAreaHeader(a, id), next = parseAreaHeader(b, id);
      change(changes, "building set", old.buildingsId, next.buildingsId);
      change(changes, "texture set", old.texturesId, next.texturesId);
      change(changes, "texture animation", old.srtAnimeIdx, next.srtAnimeIdx);
      change(changes, "pattern animation", old.patAnimeIdx, next.patAnimeIdx);
      change(changes, "exterior", old.isExterior, next.isExterior);
    }
    for (const line of changes.length ? changes : ["changed"]) rows.push({ domain: "maps", subject, text: `${subject} ${line}.` });
  }
  return rows;
}
