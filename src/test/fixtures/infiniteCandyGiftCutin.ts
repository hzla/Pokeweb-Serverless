import { writeU16, writeU32 } from "../../nds/binary";
import type { NintendoDSRom } from "../../nds/rom";

/** Seed the stock field lookup and its table alongside any existing field hooks. */
export function seedInfiniteCandyGiftCutin(rom: NintendoDSRom, game: "B2" | "W2"): void {
  const base = 0x021bd300;
  const lookup = (game === "W2" ? 0x021c206a : 0x021c2032) - base;
  const table = game === "W2" ? 0x021d2304 : 0x021d22d0;
  const field = new Uint8Array(0x16000);
  field.set(rom.files[36]);
  field.set(Buffer.from("1149031c00250026b200885a834203d10e480125845a02e0761c1f2ef4d3002d0ed0", "hex"), lookup);
  writeU32(field, lookup + 0x46, table);
  writeU32(field, lookup + 0x4a, table + 2);
  const rows = [[616, 0], [617, 39], [622, 40], [466, 41]];
  rows.forEach(([item, animation], row) => {
    const at = table - base + row * 4;
    writeU16(field, at, item);
    writeU16(field, at + 2, animation);
  });
  rom.files[36] = field;
  writeU32(rom.arm9OverlayTable, 36 * 32 + 4, base);
  writeU32(rom.arm9OverlayTable, 36 * 32 + 8, field.length);
}
