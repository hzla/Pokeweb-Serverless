import { describe, expect, it } from "vitest";
import { writeU16 } from "../nds/binary";
import { Folder, addFilePath } from "../nds/fnt";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { openNitroFsRom } from "../nds/romFileReader";
import { readOriginalSpriteFromRom } from "../pokeweb/pokemonSpriteDonor";
import type { ProjectState, PwanAnimationOverride, PwanOverrideSide } from "../pokeweb/projectStore";
import { findOriginalPokemonSprite, findPwanOverrideForSpecies, pwanOverrideSideFromCompileResult, restorePokemonSpriteFiles } from "../pokeweb/pwanAnimationModel";
import { compilePwanAnimationFrames } from "../pokeweb/pwanCompiler";

const FILES_PER_SPRITE = 20;
const BW2_FORM_SPRITE_START = 685;

/** A pokegra member that names its own slot and file, so a copy can be traced back. */
function member(slot: number, offset: number): Uint8Array {
  return Uint8Array.of(slot & 0xff, slot >> 8, offset, 0x5a);
}

/** A retail-shaped ROM: personal records and a pokegra archive long enough for Deoxys' forms. */
function donorRom(options: { idCode?: string; extraFiles?: string[] } = {}): Uint8Array<ArrayBuffer> {
  const rom = new NintendoDSRom(new Uint8Array(0x200));
  rom.data.set(new TextEncoder().encode(options.idCode ?? "IREO"), 12);
  rom.arm9 = new Uint8Array(0x100);
  rom.arm7 = new Uint8Array(4);
  rom.arm9OverlayTable = new Uint8Array(0);
  rom.filenames = new Folder();
  const personal = new NARC();
  personal.files = Array.from({ length: 650 }, () => new Uint8Array(0x4c));
  personal.files[386][0x20] = 4; // Deoxys: four forms
  writeU16(personal.files[386], 0x1e, 10); // its alternate forms start at slot 685 + 10
  const pokegra = new NARC();
  pokegra.files = Array.from({ length: (BW2_FORM_SPRITE_START + 20) * FILES_PER_SPRITE }, (_, index) =>
    member(Math.floor(index / FILES_PER_SPRITE), index % FILES_PER_SPRITE));
  const files: Array<[string, Uint8Array]> = [
    ["a/0/0/4", pokegra.save()],
    ["a/0/1/6", personal.save()],
    ...(options.extraFiles ?? []).map((path) => [path, new Uint8Array(4)] as [string, Uint8Array]),
  ];
  rom.files = files.map(([, data]) => data);
  files.forEach(([path], id) => { rom.filenames = addFilePath(rom.filenames, path, id); });
  return new Uint8Array(rom.save({ filenames: rom.filenames }));
}

/** Records every byte range the reader pulls from the file. */
class CountingBlob extends Blob {
  read = 0;
  override slice(start?: number, end?: number, contentType?: string): Blob {
    this.read += Math.max(0, (end ?? this.size) - (start ?? 0));
    return super.slice(start, end, contentType);
  }
}

function makeProject(): ProjectState {
  const rawFiles = Array.from({ length: 30 * FILES_PER_SPRITE }, (_, index) => Uint8Array.of(0xee, index % FILES_PER_SPRITE));
  return {
    session: { romName: "hack", baseVersion: "B2", baseRom: "BW2", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: "hack", idCode: "IREO", fileName: "hack.nds", size: 0 },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      pokemon_sprites: { name: "pokemon_sprites", fileId: 1, sourcePath: "a/0/0/4", fileCount: rawFiles.length, rawFiles, records: new Map(), dirty: new Set() },
    },
    texts: { banks: {} },
    formats: {},
    trpokInfo: [],
  } as unknown as ProjectState;
}

function gifSide(red: number): PwanOverrideSide {
  const compiled = compilePwanAnimationFrames([{ index: 0, width: 1, height: 1, delayMs: 100, pixels: Uint8ClampedArray.of(red, 8, 80, 255) }]);
  return pwanOverrideSideFromCompileResult({ fileName: `import-${red}.gif`, gifBytes: Uint8Array.of(1) }, compiled);
}

function streamedOverride(speciesId: number): PwanAnimationOverride {
  return { speciesId, formIndex: 0, front: gifSide(40), back: gifSide(41), nativePaletteSource: "front", carrierTemplate: "w2u-gen6-placeholder" };
}

describe("reading only the needed files from a donor ROM", () => {
  it("returns the requested archive members without reading the whole archive", async () => {
    const bytes = donorRom();
    const blob = new CountingBlob([bytes]);
    const rom = await openNitroFsRom(blob);
    const members = await rom.readArchiveMembers("a/0/0/4", [25 * 20, 25 * 20 + 19]);

    expect([...members.get(500)!]).toEqual([...member(25, 0)]);
    expect([...members.get(519)!]).toEqual([...member(25, 19)]);
    expect(blob.read).toBeLessThan(bytes.length / 10);
  });

  it("copies a species' 20 sprite files from its own slot", async () => {
    const files = await readOriginalSpriteFromRom(makeProject(), new Blob([donorRom()]), 25);

    expect(files.map((file) => [...file])).toEqual(Array.from({ length: 20 }, (_, offset) => [...member(25, offset)]));
  });

  it("finds an alternate form's slot from the donor's personal record", async () => {
    const files = await readOriginalSpriteFromRom(makeProject(), new Blob([donorRom()]), 386, 2);

    expect([...files[0]]).toEqual([...member(BW2_FORM_SPRITE_START + 10 + 1, 0)]);
    await expect(readOriginalSpriteFromRom(makeProject(), new Blob([donorRom()]), 386, 4)).rejects.toThrow("isn't in the original game");
  });

  it("refuses ROMs that can't hold the originals", async () => {
    await expect(readOriginalSpriteFromRom(makeProject(), new Blob([donorRom({ idCode: "IRBO" })]), 25)).rejects.toThrow("Black 2 or White 2");
    await expect(readOriginalSpriteFromRom(makeProject(), new Blob([donorRom({ extraFiles: ["w2anim/streams.bin"] })]), 25)).rejects.toThrow("animated sprites installed");
    await expect(readOriginalSpriteFromRom(makeProject(), new Blob([donorRom()]), 700)).rejects.toThrow("isn't in the original game");
  });
});

describe("restoring a sprite from donor files", () => {
  it("replaces an animation that came with the ROM and stops it streaming", async () => {
    const project = makeProject();
    project.pwanAnimations = { dirty: false, overrides: [streamedOverride(25)], nativeCarrierBackups: {} };
    const files = await readOriginalSpriteFromRom(project, new Blob([donorRom()]), 25);

    restorePokemonSpriteFiles(project, 25, 0, files);

    expect(project.narcs.pokemon_sprites!.rawFiles.slice(500, 520)).toEqual(files);
    expect(findPwanOverrideForSpecies(project, 25)).toBeUndefined();
    expect(project.pwanAnimations.dirty).toBe(true);
    expect(project.narcs.pokemon_sprites!.dirty.has(500)).toBe(true);
  });

  it("drops a saved original that the donor files supersede", () => {
    const project = makeProject();
    project.pwanAnimations = { dirty: false, overrides: [streamedOverride(25)], nativeCarrierBackups: { 25: Array.from({ length: 20 }, () => Uint8Array.of(1)) } };
    expect(findOriginalPokemonSprite(project, 25)).toBeDefined();

    restorePokemonSpriteFiles(project, 25, 0, Array.from({ length: 20 }, (_, offset) => member(25, offset)));

    expect(project.pwanAnimations.nativeCarrierBackups).toEqual({});
    expect(findOriginalPokemonSprite(project, 25)).toBeUndefined();
  });

  it("leaves other sprites alone", () => {
    const project = makeProject();
    project.pwanAnimations = { dirty: false, overrides: [streamedOverride(25), streamedOverride(26)], nativeCarrierBackups: {} };
    const before = project.narcs.pokemon_sprites!.rawFiles.slice(520, 540);

    restorePokemonSpriteFiles(project, 25, 0, Array.from({ length: 20 }, (_, offset) => member(25, offset)));

    expect(findPwanOverrideForSpecies(project, 26)).toBeDefined();
    expect(project.narcs.pokemon_sprites!.rawFiles.slice(520, 540)).toEqual(before);
  });
});
