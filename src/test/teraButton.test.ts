import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const source = new URL("../../runtime/mega-evolution/", import.meta.url);
const sheet = readFileSync(new URL("content/tera-button/tera.4bpp", source));
const palette = readFileSync(new URL("content/tera-button/tera.pal", source));
const mega = readFileSync(new URL("src/button_assets.h", source), "utf8");
const original = mega.split("W2U_MEGA_NATIVE_BUTTON_TILE_BYTES[] = {")[1].split("};")[0];
const megaTiles = Uint8Array.from(original.match(/0x[0-9a-f]{2}/gi)!.map(Number));

// The touch-screen BG switches between two sequences of 60 4bpp tiles.
// Palette index zero lets the underlying move menu show through.
function indices(bytes: Uint8Array, state: number) {
  return Uint8Array.from({ length: 80 * 48 }, (_, pixel) => {
    const x = pixel % 80, y = Math.floor(pixel / 80);
    const tile = state * 60 + (y >> 3) * 10 + (x >> 3);
    return (bytes[tile * 32 + (y & 7) * 4 + ((x & 7) >> 1)] >> (4 * (x & 1))) & 15;
  });
}

it("keeps the Mega button silhouette in both Tera states", () => {
  expect(sheet.length).toBe(megaTiles.length);
  for (const state of [0, 1]) {
    const mask = (v: number) => Number(v !== 0);
    expect(indices(sheet, state).map(mask)).toEqual(indices(megaTiles, state).map(mask));
  }
});

it("puts the silver state first and distinguishes the armed state with mint and white", () => {
  const colors = (state: number) => [...new Set(indices(sheet, state))].filter(Boolean)
    .map(index => palette.readUInt16LE(index * 2))
    .map(v => [v & 31, (v >> 5) & 31, (v >> 10) & 31]);
  const idle = colors(0), armed = colors(1);
  expect(idle.every(([r, g, b]) => r === g && g === b)).toBe(true);
  expect(armed).toContainEqual([31, 31, 31]);
  expect(armed.some(([r, g, b]) => r < 16 && g === 31 && b >= 24)).toBe(true);
});
