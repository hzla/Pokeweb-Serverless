import { describe, expect, it } from "vitest";
import {
  findOriginalPokemonSprite,
  findPwanOverrideForSpecies,
  pwanOverrideSideFromCompileResult,
  restoreOriginalPokemonSprite,
  upsertPwanOverride,
} from "../pokeweb/pwanAnimationModel";
import { compilePwanAnimationFrames } from "../pokeweb/pwanCompiler";
import type { ProjectState, PwanAnimationOverride, PwanOverrideSide } from "../pokeweb/projectStore";

const FILES_PER_SPRITE = 20;

function gifSide(red: number): PwanOverrideSide {
  const compiled = compilePwanAnimationFrames([{ index: 0, width: 1, height: 1, delayMs: 100, pixels: Uint8ClampedArray.of(red, 8, 80, 255) }]);
  return pwanOverrideSideFromCompileResult({ fileName: `import-${red}.gif`, gifBytes: Uint8Array.of(1) }, compiled);
}

function gifOverride(speciesId: number, red: number): PwanAnimationOverride {
  return { speciesId, formIndex: 0, front: gifSide(red), back: gifSide(red + 1), nativePaletteSource: "front", carrierTemplate: "w2u-gen6-placeholder" };
}

function nativeFiles(speciesId: number): Uint8Array[] {
  return Array.from({ length: FILES_PER_SPRITE }, (_, offset) => Uint8Array.of(speciesId, offset, 0xaa));
}

function makeProject(): ProjectState {
  const rawFiles = [...nativeFiles(0), ...nativeFiles(1), ...nativeFiles(2)];
  return {
    session: { romName: "test", baseVersion: "W2", baseRom: "BW2", fairy: false, fileIds: {}, blacklist: [] },
    romInfo: { title: "test", idCode: "IRDO", fileName: "test.nds", size: 0 },
    arm9: new Uint8Array(),
    overlays: {},
    narcs: {
      pokemon_sprites: { name: "pokemon_sprites", fileId: 1, sourcePath: "test", fileCount: rawFiles.length, rawFiles, records: new Map(), dirty: new Set() },
    },
    texts: { banks: {} },
    formats: {},
    trpokInfo: [],
  } as unknown as ProjectState;
}

function spriteFiles(project: ProjectState, speciesId: number): Uint8Array[] {
  const base = speciesId * FILES_PER_SPRITE;
  return project.narcs.pokemon_sprites!.rawFiles.slice(base, base + FILES_PER_SPRITE);
}

/** What an export does to the slot: carrier metadata and the first frame replace the native files. */
function patchCarrier(project: ProjectState, speciesId: number): void {
  const store = project.narcs.pokemon_sprites!;
  for (const offset of [0, 2, 4, 5, 6, 7, 8, 13, 14, 15, 16, 17, 18, 19]) store.rawFiles[speciesId * FILES_PER_SPRITE + offset] = Uint8Array.of(0xee, offset);
}

describe("restoring the original sprite after a GIF import", () => {
  it("removes the animation and puts back the native files from before the first import", () => {
    const project = makeProject();
    const before = spriteFiles(project, 1).map((file) => file.slice());
    upsertPwanOverride(project, gifOverride(1, 40));
    patchCarrier(project, 1);
    upsertPwanOverride(project, gifOverride(1, 120));

    expect(findOriginalPokemonSprite(project, 1)).toMatchObject({ override: { speciesId: 1 }, animatedNaturePalettes: 0 });
    expect(restoreOriginalPokemonSprite(project, 1)).toBe(true);

    expect(spriteFiles(project, 1)).toEqual(before);
    expect(findPwanOverrideForSpecies(project, 1)).toBeUndefined();
    expect(project.pwanAnimations).toMatchObject({ overrides: [], dirty: true, nativeCarrierBackups: {} });
    expect(project.narcs.pokemon_sprites!.dirty.size).toBeGreaterThan(0);
    expect(findOriginalPokemonSprite(project, 1)).toBeUndefined();
  });

  it("leaves other species' animations alone", () => {
    const project = makeProject();
    upsertPwanOverride(project, gifOverride(1, 40));
    upsertPwanOverride(project, gifOverride(2, 60));
    restoreOriginalPokemonSprite(project, 1);

    expect(findPwanOverrideForSpecies(project, 2)).toBeDefined();
    expect(findOriginalPokemonSprite(project, 2)).toBeDefined();
  });

  it("does not offer a restore when the animation came with the ROM", () => {
    const project = makeProject();
    patchCarrier(project, 1);
    const fromRom = gifOverride(1, 40);
    project.pwanAnimations = { dirty: false, overrides: [fromRom], nativeCarrierBackups: {} };
    upsertPwanOverride(project, gifOverride(1, 120));

    expect(findOriginalPokemonSprite(project, 1)).toBeUndefined();
    expect(restoreOriginalPokemonSprite(project, 1)).toBe(false);
    expect(findPwanOverrideForSpecies(project, 1)).toBeDefined();
  });
});
