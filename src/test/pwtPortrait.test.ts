import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { ensurePwtArchives } from "../pokeweb/pwtModel";
import { headCrop, portraitSources, preparePortrait, readPortrait, savePortrait, visible } from "../pokeweb/pwtPortrait";
import { romFixtureExists } from "./romFixtures";

for (const name of ["black", "white"]) {
  const fixture = new URL(`../../../clean${name}2.nds`, import.meta.url);
  it.runIf(romFixtureExists(fixture))(`exports PWT monitor portraits on ${name} 2`, async () => {
    const load = async (bytes: Uint8Array) => {
      const project = await loadProjectFromRomBytes(bytes, "test.nds", { selectedNarcs: ["message_texts","trainer_sprites","pwt_portraits"] });
      project.originalRomBytes = bytes;
      await ensurePwtArchives(project);
      return project;
    };
    const p = await load(new Uint8Array(readFileSync(fixture)));
    const iris = portraitSources(p,193)[0];
    expect(visible(readPortrait(p,193))).toBe(false);
    const crop = preparePortrait(p,193,iris,headCrop(iris));
    savePortrait(p,crop);
    const original = readPortrait(p,0);
    expect(visible(original)).toBe(true);
    expect(visible(readPortrait(p,6))).toBe(false);
    const prepared = preparePortrait(p,240,original,{x:0,y:0,size:32});
    savePortrait(p,prepared);
    const result = await load(await exportModifiedRom(p));
    expect(readPortrait(result,240)).toEqual(prepared.preview);
    expect(visible(readPortrait(result,239))).toBe(false);
    expect(visible(readPortrait(result,6))).toBe(false);
    expect(readPortrait(result,193)).toEqual(crop.preview);
    expect(readPortrait(result,0)).toEqual(original);
  },90000);
}

it("writes only the monitor tiles and limits imported artwork to 15 opaque colors", () => {
  const tiles = new Uint8Array(4160);
  tiles.set(new TextEncoder().encode("RGCN"));
  tiles[26] = 32;
  tiles[28] = 3;
  tiles[44] = 24;
  tiles[48] = 123;
  const palette = new Uint8Array(552);
  palette.set(new TextEncoder().encode("RLCN"));
  palette[36] = 16;
  const project = { narcs: { pwt_portraits: { rawFiles: [tiles, palette] } } } as Parameters<typeof readPortrait>[0];
  const image = { width: 32, height: 32, pixels: new Uint8ClampedArray(4096) };
  const crop = { x: 0, y: 0, size: 32 };
  expect(() => preparePortrait(project, 0, image, crop)).toThrow(/move the crop/i);
  image.pixels.set([255, 0, 0, 255]);
  image.pixels.set([0, 255, 0, 255], 4092);
  const result = preparePortrait(project, 0, image, crop);
  expect(result.tiles[48]).toBe(123);
  expect(result.tiles[48 + 28 * 32]).toBe(1);
  expect(result.tiles[48 + 4095]).toBe(0x20);
  expect(result.preview.pixels).toEqual(image.pixels);
  expect(tiles[48 + 4095]).toBe(0);
  for (let i = 0; i < 256; i++) image.pixels.set([i, 255 - i, 0, 255], 4 * i);
  const { preview } = preparePortrait(project, 0, image, crop);
  const colors = new Set(new Uint32Array(preview.pixels.buffer));
  expect(colors.has(0)).toBe(true);
  expect(colors.size).toBeLessThanOrEqual(16);
});
