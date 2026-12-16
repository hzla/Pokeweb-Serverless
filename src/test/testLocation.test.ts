import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readU16, readU32, writeU16 } from "../nds/binary";
import { crc16, saveLayout } from "../pokeweb/itemSaveFormat";
import { rawSaveBytesFromDesmumeDsv } from "../pokeweb/testBattle";
import { directTestSave, testDirections } from "../pokeweb/testLocation";

const position = { zoneId: 370, tileX: 697, tileZ: 239, height: -76.5, facing: "right" as const };
const fixture = (name: string) => rawSaveBytesFromDesmumeDsv(new Uint8Array(readFileSync(new URL(`../assets/testbattle/${name}`, import.meta.url))));

describe("direct field test saves", () => {
  it.each(["white.dsv", "test.sav", "Black2Upgrade.dsv", "White2Upgrade.dsv"])("arms both Continue copies and leaves actor data alone in %s", name => {
    const bw = name === "white.dsv";
    const layout = saveLayout(bw ? "BW1" : "BW2", "retail");
    const input = fixture(name);
    const flag = bw ? 0x966 : 0x965;
    const copies = [0, layout.regionSize];
    for (const half of copies) writeU16(input, half + layout.blocks[45].offset + 0x82, 7);
    const before = input.slice();
    const result = directTestSave(input, bw ? "BW" : "BW2", position, {})!;
    expect(Buffer.compare(input, before)).toBe(0);
    for (const half of copies) {
      const at = half + 0x19538, event = half + layout.blocks[45].offset;
      const bit = event + (bw ? 0x27c : 0x35e) + (flag >> 3);
      expect(readU32(result, at)).toBe(1);
      expect(readU16(result, at + 4)).toBe(position.zoneId);
      expect(readU16(result, at + 6)).toBe(0xffff);
      expect(readU16(result, at + 8)).toBe(4);
      expect(readU32(result, at + 16)).toBe((position.tileX * 16 + 8) * 4096);
      expect(readU32(result, at + 20) | 0).toBe(position.height * 4096);
      expect(readU32(result, at + 24)).toBe((position.tileZ * 16 + 8) * 4096);
      expect(result[bit]).toBe(before[bit] | (1 << (flag & 7)));
      expect(readU16(result, event + 0x82)).toBe(0);
      const table = half + layout.crcOffset, end = half + layout.footerOffset;
      expect(readU16(result, end + 14)).toBe(crc16(result.subarray(table, end)));
      for (const index of [28, 45]) {
        const { offset, size } = layout.blocks[index], start = half + offset;
        const expected = crc16(result.subarray(start, start + size));
        expect(readU16(result, start + size + 2)).toBe(expected);
        expect(readU16(result, table + index * 2)).toBe(expected);
        result.set(before.subarray(start + size + 2, start + size + 4), start + size + 2);
        result.set(before.subarray(table + index * 2, table + index * 2 + 2), table + index * 2);
      }
      result.set(before.subarray(end + 14, end + 16), end + 14);
      result.set(before.subarray(at, at + 28), at);
      result[bit] = before[bit];
      result.set(before.subarray(event + 0x82, event + 0x84), event + 0x82);
    }
    expect(Buffer.compare(result, before)).toBe(0);
  });

  it.each(["BW", "BW2"] as const)("matches the selected season in both %s copies", baseRom => {
    const raw = fixture(baseRom === "BW" ? "white.dsv" : "test.sav");
    const out = directTestSave(raw, baseRom, position, { season: "winter" })!;
    const layout = saveLayout(baseRom === "BW" ? "BW1" : "BW2", "retail");
    for (const half of [0, layout.regionSize]) {
      const { offset, size } = layout.blocks[28], start = half + offset;
      expect(out[start + 0x73]).toBe(3);
      expect(readU16(out, start + size + 2)).toBe(crc16(out.subarray(start, start + size)));
    }
  });

  it("honors the fallback, validates the destination and encodes all four directions", () => {
    const raw = fixture("white.dsv");
    expect(directTestSave(raw, "BW", position, { useWarp: true })).toBeUndefined();
    expect(directTestSave(raw, "BW", { ...position, height: 524288 }, {})).toBeUndefined();
    expect(() => directTestSave(raw, "BW", { ...position, tileX: NaN }, {})).toThrow("coordinate");
    expect(() => directTestSave(raw.slice(0, 512), "BW", position, {})).toThrow("truncated");
    testDirections.forEach((facing, i) => {
      const out = directTestSave(raw, "BW", { ...position, facing }, {})!;
      expect(readU16(out, 0x19540)).toBe(i + 1);
    });
  });
});
