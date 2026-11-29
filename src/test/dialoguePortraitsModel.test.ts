import { describe, expect, it } from "vitest";
import { writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { appendCutout256, readFieldPortrait, type PortraitImage } from "../pokeweb/dialoguePortraitArt";
import { prepareDialoguePortrait } from "../pokeweb/dialoguePortraitsModel";

const width = 80, height = 140;
function sourceArt(): PortraitImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 12; y < 120; ++y) for (let x = 6; x < 76; ++x) {
    data.set(y < 50 ? [248, 64, 40, 255] : [24, 192, 64, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function occupiedRows(image: PortraitImage) {
  const rows = new Set<number>();
  for (let y = 0; y < image.height; ++y) for (let x = 0; x < image.width; ++x) {
    if (image.data[(y * image.width + x) * 4 + 3]) rows.add(y);
  }
  return [...rows];
}

describe("Dialogue portrait PNG conversion", () => {
  it("resamples only the crop and anchors the preview at the dialogue rim", () => {
    const image = prepareDialoguePortrait(sourceArt(), { crop: { x: 0, y: 0, width, height: 42 } });
    expect([image.width, image.height]).toEqual([160, 80]);
    expect(occupiedRows(image)).toEqual(Array.from({ length: 30 }, (_, i) => i + 50));
    expect(image.data.some((value, i) => i % 4 === 1 && value > 100)).toBe(false);
  });

  it("rejects invalid or transparent crops", () => {
    expect(() => prepareDialoguePortrait(sourceArt(), { crop: { x: 70, y: 0, width: 20, height: 50 } }))
      .toThrow(/fit inside/);
    expect(() => prepareDialoguePortrait(sourceArt(), { crop: { x: 0, y: 125, width, height: 15 } }))
      .toThrow(/visible pixels/);
  });

  it("previews the same colors, transparency and outline as the encoded DS asset", () => {
    const image = prepareDialoguePortrait(sourceArt(), { outline: true });
    const archive = new NARC();
    archive.files = Array.from({ length: 9 }, () => new Uint8Array(48));
    writeU32(archive.files[5], 32, 0x100010);
    expect(appendCutout256(archive, image).visibleColors).toBeGreaterThanOrEqual(3);
    expect(readFieldPortrait(archive, 9)).toEqual(image);
  });
});
