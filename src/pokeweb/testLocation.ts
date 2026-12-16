import { writeU16, writeU32 } from "../nds/binary";
import type { Gen5BaseRom } from "./constants";
import { MATRIX_SEASONS, type MatrixSeason } from "./seasonalMatrixModel";
import { saveLayout } from "./itemSaveFormat";
import { EVENT_LAYOUTS, FIRST_WORK } from "./save/eventWork";
import { getTestBattleConfig, refreshTestBattleSaveBlockChecksum } from "./testBattle";

export type TestLocation = {
  zoneId: number;
  tileX: number;
  tileZ: number;
  height: number;
  facing: "up" | "down" | "left" | "right";
};
export type TestLocationOptions = { useWarp?: boolean; season?: MatrixSeason };
export const testDirections = ["up", "down", "left", "right"] as const;

export function validateTestLocation(p: TestLocation): void {
  if (![p.zoneId, p.tileX, p.tileZ].every(n => Number.isInteger(n) && n >= 0 && n <= 0x7fff)
    || !Number.isFinite(p.height) || !testDirections.includes(p.facing)) {
    throw new Error("The selected tile is outside the Gen 5 location coordinate range.");
  }
}

/** Write the special LOCATION in both retail copies before any item expansion or DSV conversion.
 * Continue consumes the flag once, discards the saved actor cache and loads the target zone.
 * The BW2 step warp also uses this LOCATION, but must leave the Continue flag alone.
 */
export function patchTestLocation(bytes: Uint8Array, baseRom: Gen5BaseRom, p: TestLocation, mode: "continue" | "warp", season?: MatrixSeason): Uint8Array {
  validateTestLocation(p);
  const y = Math.round(p.height * 4096);
  if (season !== undefined && !MATRIX_SEASONS.includes(season)) throw new Error("Invalid test season.");
  if (y < -0x80000000 || y > 0x7fffffff) throw new Error("The test height is out of range.");
  const family = baseRom === "BW" ? "BW1" : "BW2";
  const layout = getTestBattleConfig(baseRom).saveLayout;
  const retail = saveLayout(family, "retail");
  const situation = retail.blocks[28];
  if (bytes.length < retail.regionSize + retail.usedSize) throw new Error("The bundled test save is truncated.");
  const out = new Uint8Array(bytes);
  for (const half of [0, layout.saveHalfOffset]) {
    const loc = half + situation.offset + 0x38;
    out.fill(0, loc, loc + 28);
    writeU32(out, loc, 1);
    writeU16(out, loc + 4, p.zoneId);
    writeU16(out, loc + 6, 0xffff);
    writeU16(out, loc + 8, testDirections.indexOf(p.facing) + 1);
    writeU32(out, loc + 16, p.tileX * 0x10000 + 0x8000);
    writeU32(out, loc + 20, y);
    writeU32(out, loc + 24, p.tileZ * 0x10000 + 0x8000);
    // Continue reads the saved season before the next outdoor transition updates it.
    if (mode === "continue" && season !== undefined) out[half + situation.offset + 0x73] = MATRIX_SEASONS.indexOf(season);
    refreshTestBattleSaveBlockChecksum(out, layout, half, situation.offset, situation.size, situation.offset + situation.size + 2, 28);
    if (mode === "warp") continue;

    const event = half + layout.eventworkBlockOffset;
    const flag = family === "BW1" ? 0x966 : 0x965;
    out[event + EVENT_LAYOUTS[family].flagsAt + (flag >> 3)] |= 1 << (flag & 7);
    // Suppress the communication-room exit script so Continue does the usual fade-in.
    writeU16(out, event + (0x4041 - FIRST_WORK) * 2, 0);
    refreshTestBattleSaveBlockChecksum(out, layout, half, layout.eventworkBlockOffset, layout.eventworkBlockLength, layout.eventworkChecksumOffset, 45);
  }
  return out;
}

/** A step warp can resolve terrain in-game even if the supplied height won't fit a signed fx32. */
export function directTestSave(bytes: Uint8Array, baseRom: Gen5BaseRom, p: TestLocation, { useWarp, season }: TestLocationOptions): Uint8Array | undefined {
  validateTestLocation(p);
  const y = Math.round(p.height * 4096);
  if (useWarp || y < -0x80000000 || y > 0x7fffffff) return undefined;
  return patchTestLocation(bytes, baseRom, p, "continue", season);
}
