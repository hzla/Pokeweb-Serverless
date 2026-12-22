import { describe, expect, it } from "vitest";
import { readU16, readU32 } from "../nds/binary";
import type { NarcName } from "../pokeweb/constants";
import { getNarcFormats, type FieldSpec } from "../pokeweb/formats";
import {
  compressLz11Literal,
  decodePokemonNcecFlags,
  decompressNitro,
  exportPokemonSpritePackage,
  getPokemonAnimation,
  getPokemonCellBank,
  getPokemonMultiCellAnimation,
  getPokemonMultiCells,
  getPokemonIconImage,
  getPokemonIconPaletteAssignment,
  getPokemonIconThumbnail,
  getPokemonPalettes,
  getPokemonRigAtlasDimensions,
  getPokemonSpriteFormOptions,
  getPokemonSpriteImage,
  getRigCells,
  importPokemonAnimationBundle,
  importPokemonSpritePackage,
  installPokemonIconPayload,
  parsePokemonAnimation,
  parsePokemonCellBank,
  parsePokemonMultiCells,
  parseRigCells,
  pokemonAnimationPlayerStateAtTick,
  pokemonAnimationSequenceTotalTicks,
  replaceRigCells,
  resolvePokemonIconAddress,
  resolvePokemonSpriteId,
  scalePokemonAnimationDurations,
  setPokemonAnimation,
  setPokemonAnimationFrame,
  setPokemonCellBank,
  setPokemonIconImage,
  setPokemonIconPaletteAssignment,
  setPokemonMultiCellAnimation,
  setPokemonMultiCells,
  setPokemonPalette,
  setPokemonSpriteImage,
  updatePokemonAnimationFrame,
  updatePokemonNcecFlags,
  type RgbaImageData,
} from "../pokeweb/pokemonSpriteModel";
import {
  buildPokemonAnimationAssetBundle,
  buildPokemonAnimationFile,
  buildPokemonCellBankFile,
  buildPokemonCellBankFileFromCells,
  buildPokemonCellBankFileFromParsed,
  buildPokemonMultiCellsFileFromParsed,
  buildRigCellsFile,
  packagePokemonAnimationBundle,
  packagePokemonCustomSpriteBundle,
  parsePokemonCustomSpriteBundle,
  type PokemonAnimationBundleFileIndex,
} from "../pokeweb/pokemonSpriteWriters";
import type { NarcStore, ProjectState } from "../pokeweb/projectStore";

describe("pokemonSpriteModel", () => {
  it("decodes and updates known NCEC stop metadata without changing trailing bytes", () => {
    expect(decodePokemonNcecFlags(new Uint8Array([0xff, 1, 7, 9, 0xaa]))).toEqual({
      available: true,
      stopMode: "nonstop",
      rawStopCount: 0xff,
      flyFlag: 1,
      stopNodes: [],
    });
    expect(decodePokemonNcecFlags(new Uint8Array([2, 0, 7, 9]))).toEqual({
      available: true,
      stopMode: "automatic",
      rawStopCount: 2,
      flyFlag: 0,
      stopNodes: [7, 9],
    });
    expect(decodePokemonNcecFlags(new Uint8Array([3, 2, 7, 9]))).toMatchObject({ stopMode: "unknown", rawStopCount: 3, flyFlag: 2 });
    expect(decodePokemonNcecFlags(new Uint8Array([10, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0, 0]))).toMatchObject({
      stopMode: "automatic",
      rawStopCount: 10,
      stopNodes: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    });

    expect(updatePokemonNcecFlags(new Uint8Array([0xff, 1, 7, 9, 0xaa]), {
      stopMode: "automatic",
      flyFlag: 0,
      stopNodes: [3],
    })).toEqual(new Uint8Array([1, 0, 3, 9, 0xaa]));
    expect(updatePokemonNcecFlags(new Uint8Array([1, 0, 3, 9, 0xaa]), {
      stopMode: "nonstop",
      flyFlag: 1,
      stopNodes: [],
    })).toEqual(new Uint8Array([0xff, 1, 3, 9, 0xaa]));
    expect(updatePokemonNcecFlags(new Uint8Array(16), {
      stopMode: "automatic",
      flyFlag: 0,
      stopNodes: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    })).toEqual(new Uint8Array([10, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0, 0]));
  });

  it("resolves BW2 alternate form sprite IDs from personal data", () => {
    const project = makeProject();

    expect(resolvePokemonSpriteId(project, 1, 0)).toBe(1);
    expect(resolvePokemonSpriteId(project, 1, 1)).toBe(688);
  });

  it("resolves W2U expanded form personal entries to their form sprite sets", () => {
    const project = makeW2uProject();

    expect(resolvePokemonSpriteId(project, 448, 1)).toBe(815);
    expect(resolvePokemonSpriteId(project, 1076, 0)).toBe(815);
    expect(getPokemonSpriteFormOptions(project, 1076)).toEqual([{ formIndex: 0, label: "Lucario-Mega", spriteId: 815 }]);
    expect(getPokemonSpriteImage(project, 815, { kind: "sprite", side: "front", gender: "male" }, "normal").width).toBe(96);
  });

  it("resolves expanded base species through the relocated Gen 7-9 static asset windows", () => {
    const project = makeW2uProject();

    expect(resolvePokemonSpriteId(project, 721)).toBe(721);
    expect(resolvePokemonSpriteId(project, 722)).toBe(950);
    expect(resolvePokemonSpriteId(project, 809)).toBe(1037);
    expect(resolvePokemonSpriteId(project, 810)).toBe(1200);
    expect(resolvePokemonSpriteId(project, 899)).toBe(1289);
    expect(resolvePokemonSpriteId(project, 1023)).toBe(1413);
  });

  it("resolves W2U icon archive and palette keys independently from battle sprite IDs", () => {
    const project = makeW2uProject();
    const icons = project.narcs.pokemon_icons!.rawFiles;
    icons.length = 2162;
    icons.fill(new Uint8Array(), 12);
    icons[2160] = makeIconFile();

    expect(resolvePokemonIconAddress(project, 448, 1, 815)).toEqual({ archiveSpriteId: 1076, paletteKey: 1076 });
    expect(resolvePokemonIconAddress(project, 1076, 0, 815)).toEqual({ archiveSpriteId: 1076, paletteKey: 1076 });
    expect(resolvePokemonIconAddress(project, 730, 0, 958)).toEqual({ archiveSpriteId: 956, paletteKey: 730 });
    expect(resolvePokemonIconAddress(project, 899, 0, 1289)).toEqual({ archiveSpriteId: 1289, paletteKey: 899 });
  });

  it("reads and writes W2U external icon palette assignments", () => {
    const project = makeW2uProject();
    project.fileSystem = {
      replacements: {},
      additions: { "pokeicon_palette_map.bin": new Uint8Array(1100) },
    };

    setPokemonIconPaletteAssignment(project, 1076, "male", 2);
    setPokemonIconPaletteAssignment(project, 1076, "female", 1);

    expect(project.fileSystem.additions?.["pokeicon_palette_map.bin"]?.[1076]).toBe(0x12);
    expect(getPokemonIconPaletteAssignment(project, 1076, "male")).toEqual({ editable: true, paletteId: 2 });
    expect(getPokemonIconPaletteAssignment(project, 1076, "female")).toEqual({ editable: true, paletteId: 1 });

    setPokemonIconPaletteAssignment(project, 1076, "both", 2);
    expect(project.fileSystem.additions?.["pokeicon_palette_map.bin"]?.[1076]).toBe(0x22);
    expect(project.arm9Dirty).not.toBe(true);
  });

  it('routes relocated Megas through form sprite icons without taking Gen 8 base icons', () => {
    const project = makeW2uProject();
    const personal = project.narcs.personal!;
    personal.rawFiles.length = 1338;
    personal.fileCount = 1338;
    personal.rawFiles[6] = new Uint8Array(packRows(project.formats.personal!, [{ form_id: 1292, num_forms: 4, form: 784 }]));
    for (const id of [1292, 1293, 1294]) personal.rawFiles[id] = new Uint8Array(packRows(project.formats.personal!, [{ num_forms: 1 }]));
    project.texts.banks.pokedex![6] = 'Charizard';
    project.texts.banks.pokedex![1292] = 'Charizard-Mega-X';
    project.texts.banks.pokedex![1293] = 'Charizard-Mega-Y';
    project.texts.banks.pokedex![1294] = 'Charizard-Mega-G';
    const icons = project.narcs.pokemon_icons!.rawFiles;
    icons.length = 3116;
    // A valid icon at the old direct address belongs to a Gen 8 base species.
    icons[2592] = makeIconFile();
    expect(resolvePokemonIconAddress(project, 6, 1, 1508)).toEqual({ archiveSpriteId: 1508, paletteKey: 1508 });
    expect(resolvePokemonIconAddress(project, 1292, 0, 1508)).toEqual({ archiveSpriteId: 1508, paletteKey: 1508 });
    expect(resolvePokemonIconAddress(project, 6, 3, 1510)).toEqual({ archiveSpriteId: 1510, paletteKey: 1510 });
    expect(resolvePokemonIconAddress(project, 902, 0, 1292)).toEqual({ archiveSpriteId: 1292, paletteKey: 902 });
    expect(getPokemonSpriteFormOptions(project, 6).map(row => row.label)).toEqual(['Base Form', 'Mega-X', 'Mega-Y', 'Mega-G']);
  });

  it("installs a W2U Mega icon into its direct form-personal archive slot", () => {
    const project = makeW2uProject();
    const icons = project.narcs.pokemon_icons!.rawFiles;
    icons.length = 2162;
    icons.fill(new Uint8Array(), 12);
    icons[2160] = makeIconFile();
    project.fileSystem = {
      replacements: {},
      additions: { "pokeicon_palette_map.bin": new Uint8Array(1100) },
    };
    const male = Uint8Array.of(0x52, 1, 2, 3);

    installPokemonIconPayload(project, 815, {
      male,
      female: new Uint8Array(),
      malePaletteId: 2,
      femalePaletteId: 1,
    }, resolvePokemonIconAddress(project, 448, 1, 815));

    expect(icons[2160]).toEqual(male);
    expect(project.narcs.pokemon_icons?.dirty.has(2160)).toBe(true);
    expect(project.fileSystem.additions?.["pokeicon_palette_map.bin"]?.[1076]).toBe(0x12);
  });

  it("does not reverse-map normal species IDs through hacked cosmetic form ranges", () => {
    const project = makeProject();
    const formats = getNarcFormats("BW2");
    const rowLength = formats.personal!.reduce((sum, [size]) => sum + size, 0);
    const personal = Array.from({ length: 710 }, () => new Uint8Array(rowLength));
    personal[709] = new Uint8Array(packRows(formats.personal!, [{ form_id: 22, form: 23, num_forms: 42 }]));
    project.narcs.personal = makeStore("personal", personal);

    expect(resolvePokemonSpriteId(project, 22, 0)).toBe(22);
    expect(getPokemonSpriteFormOptions(project, 22)).toEqual([{ formIndex: 0, label: "Base Form", spriteId: 22 }]);
  });

  it("round-trips literal LZ11 data", () => {
    const source = new Uint8Array(Array.from({ length: 257 }, (_, index) => (index * 17) & 0xff));
    const compressed = compressLz11Literal(source);

    expect(compressed[0]).toBe(0x11);
    expect(decompressNitro(compressed)).toEqual(source);
  });

  it("exports and imports Frost pksprdat sprite packages", () => {
    const project = makeProject();
    const exported = exportPokemonSpritePackage(project, 1);
    project.narcs.pokemon_sprites!.rawFiles[20] = new Uint8Array([1, 2, 3]);

    importPokemonSpritePackage(project, 1, exported);

    expect(project.narcs.pokemon_sprites!.rawFiles[20]).toEqual(makeCompressedSprite());
    expect(project.narcs.pokemon_sprites!.dirty.has(20)).toBe(true);
    expect(project.narcs.pokemon_sprites!.dirty.has(39)).toBe(true);
  });

  it("decodes, validates, and writes battle sprite PNG data", () => {
    const project = makeProject();
    const image = getPokemonSpriteImage(project, 1, { kind: "sprite", side: "front", gender: "male" }, "normal");
    expect(image.width).toBe(96);
    expect(image.height).toBe(96);
    expect(image.pixels[0]).toBe(8);

    setPokemonSpriteImage(project, 1, { kind: "sprite", side: "front", gender: "male" }, "normal", image);
    const rewritten = getPokemonSpriteImage(project, 1, { kind: "sprite", side: "front", gender: "male" }, "normal");

    expect(rewritten.pixels[0]).toBe(8);
    expect(project.narcs.pokemon_sprites!.dirty.has(20)).toBe(true);
    expect(() =>
      setPokemonSpriteImage(project, 1, { kind: "sprite", side: "front", gender: "male" }, "normal", {
        width: 95,
        height: 96,
        pixels: new Uint8ClampedArray(95 * 96 * 4),
      }),
    ).toThrow(/96 x 96/u);
  });

  it("uses expanded rig atlas projects and grows legacy rig image storage", () => {
    const project = makeProject();
    project.rigAtlas = { width: 256, height: 256, expanded: true };
    project.narcs.pokemon_sprites!.rawFiles[22] = makeCompressedRigWithHeader(256, 128);

    expect(getPokemonRigAtlasDimensions(project)).toEqual({ width: 256, height: 256 });
    const image = getPokemonSpriteImage(project, 1, { kind: "rig", side: "front", gender: "male" }, "normal");
    expect(image.width).toBe(256);
    expect(image.height).toBe(256);

    setPokemonSpriteImage(project, 1, { kind: "rig", side: "front", gender: "male" }, "normal", {
      width: 256,
      height: 256,
      pixels: new Uint8ClampedArray(256 * 256 * 4),
    });
    const rewritten = decompressNitro(project.narcs.pokemon_sprites!.rawFiles[22]);

    expect(rewritten.length).toBe(48 + 256 * 256 / 2);
    expect(readU32(rewritten, 8)).toBe(rewritten.length);
    expect(readU32(rewritten, 0x14)).toBe(0x20 + 256 * 256 / 2);
    expect(readU16(rewritten, 0x18)).toBe(32);
    expect(readU16(rewritten, 0x1a)).toBe(32);
    expect(readU32(rewritten, 0x28)).toBe(256 * 256 / 2);
    expect(project.narcs.pokemon_sprites!.dirty.has(22)).toBe(true);
  });

  it("writes normal and shiny palettes at Frost offsets", () => {
    const project = makeProject();
    const next = Array.from({ length: 16 }, (_, index) => ({ r: index * 8, g: index * 4, b: index * 2 }));

    setPokemonPalette(project, 1, "shiny", next);

    expect(getPokemonPalettes(project, 1).shiny[3].r).toBeGreaterThan(0);
    expect(project.narcs.pokemon_sprites!.dirty.has(39)).toBe(true);
  });

  it.each(["normal", "shiny"] as const)("saves the reported RGB color to the nearest %s palette color", kind => {
    const project = makeProject();
    const palettes = getPokemonPalettes(project, 1);
    const next = palettes[kind].map(color => ({ ...color }));
    next[1] = { r: 58, g: 160, b: 131 };
    setPokemonPalette(project, 1, kind, next);
    const saved = getPokemonPalettes(project, 1);
    expect(saved[kind][1]).toEqual({ r: 57, g: 156, b: 132 });
    expect(saved[kind].filter((_color, i) => i !== 1)).toEqual(palettes[kind].filter((_color, i) => i !== 1));
    expect(saved[kind === "normal" ? "shiny" : "normal"]).toEqual(palettes[kind === "normal" ? "shiny" : "normal"]);
  });

  it("selects a nearest representable channel for every 8-bit input and preserves saved colors", () => {
    const project = makeProject();
    const levels = Array.from({ length: 32 }, (_unused, i) => Math.floor(i * 8.25));
    for (let start = 0; start < 256; start += 16) {
      const requested = Array.from({ length: 16 }, (_unused, i) => ({ r: start + i, g: start + i, b: start + i }));
      setPokemonPalette(project, 1, "normal", requested);
      const saved = getPokemonPalettes(project, 1).normal;
      saved.forEach((color, i) => {
        const distance = Math.min(...levels.map(level => Math.abs(level - requested[i]!.r)));
        expect(Math.abs(color.r - requested[i]!.r)).toBe(distance);
        expect(color).toEqual({ r: color.r, g: color.r, b: color.r });
      });
      const bytes = project.narcs.pokemon_sprites!.rawFiles[38]!.slice();
      setPokemonPalette(project, 1, "normal", saved);
      expect(project.narcs.pokemon_sprites!.rawFiles[38]).toEqual(bytes);
    }
  });

  it("uses BW2 icon indexing and validates icon imports", () => {
    const project = makeProject();
    const icon = getPokemonIconImage(project, 1, "male", 0);
    expect(icon.width).toBe(32);
    expect(icon.height).toBe(64);
    expect(icon.pixels[0]).toBe(8);

    setPokemonIconImage(project, 1, "male", 0, icon);

    expect(project.narcs.pokemon_icons!.dirty.has(10)).toBe(true);
    expect(() => setPokemonIconImage(project, 1, "male", 0, { width: 31, height: 64, pixels: new Uint8ClampedArray(31 * 64 * 4) })).toThrow(/32 x 64/u);
  });

  it("matches icon colors in BGR555 and optionally fits unmatched colors without making them transparent", () => {
    const project = makeProject();
    const icon = getPokemonIconImage(project, 1, "male", 0);
    const colors = project.narcs.pokemon_icons!.rawFiles[0]!;
    writeU16(colors, 40, rgb555(31, 0, 0)); // The transparent entry must never match an opaque pixel.
    writeU16(colors, 40 + 2, rgb555(1, 1, 1));
    writeU16(colors, 40 + 4, rgb555(30, 0, 0));
    icon.pixels.set([9, 9, 9, 255, 255, 0, 0, 0], 0);
    setPokemonIconImage(project, 1, "male", 0, icon);
    expect([...getPokemonIconImage(project, 1, "male", 0).pixels.slice(0, 8)]).toEqual([8, 8, 8, 255, 255, 0, 0, 0]);

    icon.pixels.set([255, 0, 0, 255], 4);
    const previous = project.narcs.pokemon_icons!.rawFiles[10];
    expect(() => setPokemonIconImage(project, 1, "male", 0, icon)).toThrow(/outside the selected icon palette/u);
    expect(project.narcs.pokemon_icons!.rawFiles[10]).toBe(previous);
    setPokemonIconImage(project, 1, "male", 0, icon, true);
    expect([...getPokemonIconImage(project, 1, "male", 0).pixels.slice(4, 8)]).toEqual([247, 0, 0, 255]);
  });

  it("previews shared icon artwork with the female palette assignment", () => {
    const project = makeProject();
    const icons = project.narcs.pokemon_icons!.rawFiles;
    icons[11] = new Uint8Array();
    writeU16(icons[0], 40 + 32 + 2, rgb555(31, 0, 0));
    setPokemonIconPaletteAssignment(project, 1, "male", 0);
    setPokemonIconPaletteAssignment(project, 1, "female", 1);

    expect([...getPokemonIconImage(project, 1, "male").pixels.slice(0, 4)]).toEqual([8, 8, 8, 255]);
    expect([...getPokemonIconImage(project, 1, "female").pixels.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect(icons[11]).toHaveLength(0);
  });

  it("uses a form's ROM icon and palette in thumbnails, with a fallback for missing artwork", () => {
    const project = makeProject();
    const personal = project.narcs.personal!.rawFiles;
    const icons = project.narcs.pokemon_icons!.rawFiles;
    personal[1] = packRows(project.formats.personal!, [{ form_id: 2, num_forms: 2, form: 3 }]);
    personal[2] = packRows(project.formats.personal!, [{ gender: 254 }]);
    const formIconFile = 8 + 688 * 2;
    icons[formIconFile] = makeIconFile();
    writeU16(icons[0], 40 + 32 + 2, rgb555(31, 0, 0));
    setPokemonIconPaletteAssignment(project, 1, "male", 0);
    setPokemonIconPaletteAssignment(project, 688, "female", 1);

    expect([...getPokemonIconThumbnail(project, 1, 0)!.pixels.slice(0, 4)]).toEqual([8, 8, 8, 255]);
    const form = getPokemonIconThumbnail(project, 1, 1)!;
    expect([form.width, form.height, ...form.pixels.slice(0, 4)]).toEqual([32, 32, 255, 0, 0, 255]);
    icons[formIconFile] = new Uint8Array();
    expect(getPokemonIconThumbnail(project, 1, 1)).toBeUndefined();
    icons[formIconFile] = new Uint8Array(1072);
    expect(getPokemonIconThumbnail(project, 1, 1)).toBeUndefined();
  });

  it("parses and edits NitroPaint NANR animation frames", () => {
    const project = makeProject();

    const animation = getPokemonAnimation(project, 1, "front");
    expect(animation.sequences).toHaveLength(1);
    expect(animation.sequences[0].mode).toBe(2);
    expect(animation.sequences[0].frames[1]).toMatchObject({
      duration: 4,
      cellIndex: 0,
      x: 12,
      y: -8,
      xScale: 1.5,
      yScale: 0.5,
      frameType: "index-srt",
    });

    setPokemonAnimationFrame(project, 1, "front", 0, 1, {
      duration: 7,
      cellIndex: 0,
      x: -3,
      y: 9,
      rotation: 180,
      xScale: 1.25,
      yScale: 0.75,
    });
    const edited = getPokemonAnimation(project, 1, "front").sequences[0].frames[1];
    expect(edited.duration).toBe(7);
    expect(edited.x).toBe(-3);
    expect(edited.y).toBe(9);
    expect(edited.rotation).toBe(180);
    expect(edited.xScale).toBe(1.25);
    expect(project.narcs.pokemon_sprites!.dirty.has(25)).toBe(true);
  });

  it("preserves duration-zero NANR keyframes when rebuilding and editing", () => {
    const built = buildPokemonAnimationFile({
      targetType: 1,
      frames: [[
        { duration: 3, cellIndex: 0, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 0, cellIndex: 0, x: 20, y: 10, rotation: 90, xScale: 2, yScale: 2 },
        { duration: 4, cellIndex: 0, x: 1, y: 2, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 0, cellIndex: 0, x: 30, y: 15, rotation: 180, xScale: 3, yScale: 3 },
      ]],
    });
    expect(parsePokemonAnimation(built).sequences[0].frames.map((frame) => frame.duration)).toEqual([3, 0, 4, 0]);

    const project = makeProject();
    setPokemonAnimationFrame(project, 1, "front", 0, 1, {
      duration: 0,
      cellIndex: 0,
      x: 12,
      y: -8,
      rotation: 0,
      xScale: 1,
      yScale: 1,
    });
    scalePokemonAnimationDurations(project, 1, "front", 2);

    expect(getPokemonAnimation(project, 1, "front").sequences[0].frames.map((frame) => frame.duration)).toEqual([6, 0]);
  });

  it("skips duration-zero keyframes during Nitro-compatible playback", () => {
    const sequence = parsePokemonAnimation(buildPokemonAnimationFile({
      targetType: 1,
      mode: 2,
      frames: [[
        { duration: 0, cellIndex: 9, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 2, cellIndex: 1, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 0, cellIndex: 8, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 3, cellIndex: 2, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        { duration: 0, cellIndex: 7, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
      ]],
    })).sequences[0];

    expect(pokemonAnimationSequenceTotalTicks(sequence)).toBe(5);
    expect([0, 1, 2, 3, 4, 5].map((tick) => sequence.frames[pokemonAnimationPlayerStateAtTick(sequence, tick).frameIndex].cellIndex)).toEqual([1, 1, 2, 2, 2, 1]);
    expect(pokemonAnimationPlayerStateAtTick(sequence, 2).frameStartTick).toBe(2);
    expect(pokemonAnimationPlayerStateAtTick(sequence, 5).frameStartTick).toBe(5);
  });

  it("rejects animation sequences made entirely from skipped keyframes", () => {
    const project = makeProject();
    const animation = getPokemonAnimation(project, 1, "front");
    animation.sequences[0].frames.forEach((frame) => {
      frame.duration = 0;
    });

    expect(() => setPokemonAnimation(project, 1, "front", animation)).toThrow(/at least one displayed keyframe/u);
    setPokemonAnimationFrame(project, 1, "front", 0, 1, {
      duration: 0,
      cellIndex: 0,
      x: 12,
      y: -8,
      rotation: 0,
      xScale: 1,
      yScale: 1,
    });
    expect(() => setPokemonAnimationFrame(project, 1, "front", 0, 0, {
      duration: 0,
      cellIndex: 0,
      x: 0,
      y: 0,
      rotation: 0,
      xScale: 1,
      yScale: 1,
    })).toThrow(/at least one displayed keyframe/u);
  });

  it("edits translation-only NANR frames without converting them to SRT", () => {
    const project = makeProject();

    const animation = getPokemonAnimation(project, 1, "back");
    expect(animation.sequences[0].frames[1]).toMatchObject({
      duration: 5,
      cellIndex: 0,
      x: 6,
      y: -4,
      rotation: 0,
      xScale: 1,
      yScale: 1,
      frameType: "index-t",
    });

    const editedAnimation = updatePokemonAnimationFrame(project, 1, "back", 0, 1, {
      duration: 9,
      x: -12,
      y: 11,
      rotation: 270,
      xScale: 2,
      yScale: 0.5,
    });
    const edited = editedAnimation.sequences[0].frames[1];
    expect(edited).toMatchObject({
      duration: 9,
      cellIndex: 0,
      x: -12,
      y: 11,
      rotation: 0,
      xScale: 1,
      yScale: 1,
      frameType: "index-t",
    });
    expect(project.narcs.pokemon_sprites!.dirty.has(34)).toBe(true);
  });

  it("parses NitroPaint NCER cell banks for animation rendering", () => {
    const bank = parsePokemonCellBank(makeNcerFile(), "front");

    expect(bank.mappingMode).toBe(0);
    expect(bank.cells[0]).toMatchObject({ nAttribs: 2, minX: -8, minY: -16, maxX: 24, maxY: 32 });
    expect(bank.cells[0].oams[0]).toMatchObject({ x: 0, y: 0, width: 16, height: 16, characterName: 3, palette: 2 });
    expect(bank.cells[0].oams[1]).toMatchObject({ x: -8, y: -16, width: 16, height: 8, characterName: 10, palette: 1, flipX: true });
    expect(getPokemonCellBank(makeProject(), 1, "front").cells[0].oams).toHaveLength(2);
  });

  it("builds NitroPaint-compatible NCER cells with pivot-relative OAM tiling", () => {
    const file = buildPokemonCellBankFile([
      { name: "wing", cellX: 32, cellY: 16, width: 40, height: 32, spriteX: -10, spriteY: 5, pivot: { x: 12, y: 16 } },
    ]);

    const bank = parsePokemonCellBank(file, "front");

    expect(bank.mappingMode).toBe(4);
    expect(bank.cells).toHaveLength(1);
    expect(bank.cells[0]).toMatchObject({ minX: -12, minY: -16, maxX: 28, maxY: 16 });
    expect(bank.cells[0].oams.map((oam) => [oam.width, oam.height])).toEqual([
      [32, 32],
      [8, 32],
    ]);
    expect(bank.cells[0].oams[0].characterName).toBe(68);
  });

  it("builds explicit NCER cells for shared-tile flipbook poses", () => {
    const file = buildPokemonCellBankFileFromCells([
      {
        oams: [
          { x: -24, y: -16, width: 8, height: 8, characterName: 4 },
          { x: -16, y: -16, width: 8, height: 8, characterName: 4 },
        ],
      },
      {
        oams: [{ x: -20, y: -12, width: 16, height: 16, characterName: 12 }],
      },
    ]);

    const bank = parsePokemonCellBank(file, "front");

    expect(bank.mappingMode).toBe(4);
    expect(bank.cells).toHaveLength(2);
    expect(bank.cells[0]).toMatchObject({ minX: -24, minY: -16, maxX: -8, maxY: -8 });
    expect(bank.cells[0].oams.map((oam) => oam.characterName)).toEqual([4, 4]);
    expect(bank.cells[1].oams[0]).toMatchObject({ x: -20, y: -12, width: 16, height: 16, characterName: 12 });
  });

  it("builds multi-sequence NANR files with local start frame zero", () => {
    const file = buildPokemonAnimationFile({
      targetType: 1,
      frames: [
        [
          { duration: 4, cellIndex: 1, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
          { duration: 4, cellIndex: 2, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        ],
        [
          { duration: 4, cellIndex: 3, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
          { duration: 4, cellIndex: 4, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
        ],
      ],
    });

    const animation = parsePokemonAnimation(file);

    expect(animation.sequences.map((sequence) => sequence.startFrameIndex)).toEqual([0, 0]);
    expect(animation.sequences.map((sequence) => sequence.frames.map((frame) => frame.cellIndex))).toEqual([[1, 2], [3, 4]]);
  });

  it("builds and imports front NCER/NANR/NMCR/NMAR/NCEC animation bundles", () => {
    const project = makeProject();
    const rawBundle = buildPokemonAnimationAssetBundle({
      side: "front",
      loopDuration: 12,
      parts: [
        {
          name: "body",
          cellX: 0,
          cellY: 0,
          width: 16,
          height: 16,
          spriteX: -8,
          spriteY: -8,
          pivot: { x: 8, y: 8 },
          z: 10,
          frames: [
            { duration: 6, cellIndex: 0, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 },
            { duration: 6, cellIndex: 0, x: 2, y: -1, rotation: 15, xScale: 1.1, yScale: 0.9 },
          ],
        },
        { name: "ear", cellX: 16, cellY: 0, width: 16, height: 16, spriteX: 4, spriteY: 4, pivot: { x: 4, y: 12 }, z: 20 },
      ],
    });
    const bundle = {
      side: rawBundle.side,
      files: Object.fromEntries(
        Object.entries(rawBundle.files).map(([key, file]) => {
          const index = Number(key) as PokemonAnimationBundleFileIndex;
          return [index, index === 8 || index === 17 ? file : compressLz11Literal(file!)];
        }),
      ) as typeof rawBundle.files,
    };

    expect(parsePokemonAnimation(rawBundle.files[5]!, "front").sequences[0].frames[1]).toMatchObject({ x: 2, y: -1, frameType: "index-srt" });
    const rawMultiCells = parsePokemonMultiCells(rawBundle.files[6]!, "front");
    expect(rawMultiCells.cells).toHaveLength(2);
    expect(rawMultiCells.cells[0].nodes).toHaveLength(2);
    expect(rawMultiCells.cells[1].nodes).toHaveLength(2);
    expect(readU32(rawBundle.files[6]!, 0x1c)).toBe(0x14);
    expect(readU32(rawBundle.files[6]!, 0x28)).toBe(0);
    importPokemonAnimationBundle(project, 1, packagePokemonAnimationBundle(bundle));

    expect(project.narcs.pokemon_sprites!.dirty.has(24)).toBe(true);
    expect(project.narcs.pokemon_sprites!.dirty.has(28)).toBe(true);
    expect(getPokemonAnimation(project, 1, "front").sequences).toHaveLength(2);
    expect(getPokemonAnimation(project, 1, "front").sequences[0].frames[1].rotation).toBeCloseTo(15, 1);
    expect(getPokemonMultiCells(project, 1, "front").cells[0].nodes[0]).toMatchObject({ sequenceNumber: 0, visible: true });
    expect(getPokemonMultiCellAnimation(project, 1, "front").sequences[0].frames[0]).toMatchObject({ duration: 12, cellIndex: 0 });
  });

  it("round-trips structured NANR and NMAR records without forcing SRT frames", () => {
    const nanr = parsePokemonAnimation(
      buildPokemonAnimationFile([
        {
          index: 0,
          frameCount: 1,
          startFrameIndex: 0,
          motionType: 0,
          targetType: 1,
          mode: 2,
          frames: [{ duration: 3, cellIndex: 0, x: 9, y: 9, rotation: 90, xScale: 2, yScale: 2, frameType: "index", valueOffset: 0, sequenceFrameOffset: 0 }],
        },
        {
          index: 1,
          frameCount: 1,
          startFrameIndex: 0,
          motionType: 2,
          targetType: 1,
          mode: 3,
          frames: [{ duration: 5, cellIndex: 0, x: -7, y: 8, rotation: 0, xScale: 1, yScale: 1, frameType: "index-t", valueOffset: 0, sequenceFrameOffset: 0 }],
        },
      ]),
      "front",
    );
    const rebuiltNanr = parsePokemonAnimation(buildPokemonAnimationFile(nanr.sequences), "front");
    const nmar = parsePokemonAnimation(
      buildPokemonAnimationFile([{ ...nanr.sequences[1], targetType: 2, frames: nanr.sequences[1].frames.map((frame) => ({ ...frame, cellIndex: 1 })) }]),
      "front",
      "RAMN",
    );

    expect(rebuiltNanr.sequences.map((sequence) => sequence.motionType)).toEqual([0, 2]);
    expect(rebuiltNanr.sequences[0].frames[0]).toMatchObject({ frameType: "index", x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 });
    expect(rebuiltNanr.sequences[1].frames[0]).toMatchObject({ frameType: "index-t", x: -7, y: 8 });
    expect(nmar.sequences[0]).toMatchObject({ targetType: 2, motionType: 2 });
    expect(nmar.sequences[0].frames[0].cellIndex).toBe(1);
  });

  it("round-trips structured NCER, NMCR, and NCEC sidecar records", () => {
    const cellBank = parsePokemonCellBank(makeNcerFile(), "front");
    cellBank.mappingMode = 4;
    cellBank.cells[0].cellAttr = 7;
    cellBank.cells[0].oams[0].priority = 2;
    cellBank.cells[0].oams[0].flipY = true;
    const rebuiltBank = parsePokemonCellBank(buildPokemonCellBankFileFromParsed(cellBank), "front");

    const multiCells = parsePokemonMultiCells(
      buildPokemonMultiCellsFileFromParsed([
        {
          index: 0,
          cellAnimationCount: 3,
          nodes: [
            { sequenceNumber: 0, x: -4, y: 5, nodeAttr: 0, cellAnimationIndex: 2, playMode: 3, visible: false },
            { sequenceNumber: 1, x: 6, y: -7, nodeAttr: 0, cellAnimationIndex: 1, playMode: 1, visible: true },
          ],
        },
      ]),
      "front",
    );
    const rigCells = parseRigCells(
      buildRigCellsFile({
        flags: new Uint8Array([0xaa, 0xbb]),
        cells: [{ cellX: 8, cellY: 16, width: 24, height: 32, spriteX: -4, spriteY: 12, subCell: { cellX: 40, cellY: 48, width: 8, height: 16, spriteX: 2, spriteY: 3, subCell: undefined as never } }],
      }),
    );

    expect(rebuiltBank.mappingMode).toBe(4);
    expect(rebuiltBank.cells[0]).toMatchObject({ cellAttr: 7, minX: -8, minY: -16, maxX: 16, maxY: 16 });
    expect(rebuiltBank.cells[0].oams[0]).toMatchObject({ priority: 2, flipY: true });
    expect(multiCells.cells[0]).toMatchObject({ cellAnimationCount: 3 });
    expect(multiCells.cells[0].nodes[0]).toMatchObject({ sequenceNumber: 0, x: -4, y: 5, cellAnimationIndex: 2, playMode: 3, visible: false });
    expect(rigCells.flags).toEqual(new Uint8Array([0xaa, 0xbb]));
    expect(rigCells.cells[0]).toMatchObject({ cellX: 8, cellY: 16, width: 24, height: 32, spriteX: -4, spriteY: 12 });
    expect(rigCells.cells[0].subCell).toMatchObject({ cellX: 40, cellY: 48, width: 8, height: 16 });
  });

  it("applies structured sidecar edits and rejects invalid animation references", () => {
    const project = makeProject();
    const animation = getPokemonAnimation(project, 1, "front");
    animation.sequences[0].frames = [
      { ...animation.sequences[0].frames[0], duration: 2, cellIndex: 0 },
      { ...animation.sequences[0].frames[0], duration: 4, cellIndex: 0 },
      { ...animation.sequences[0].frames[0], duration: 6, cellIndex: 0 },
    ];
    animation.sequences[0].frameCount = 3;
    setPokemonAnimation(project, 1, "front", animation);

    const multiAnimation = getPokemonMultiCellAnimation(project, 1, "front");
    multiAnimation.sequences[0].frames.push({ ...multiAnimation.sequences[0].frames[0], duration: 5, cellIndex: 1 });
    multiAnimation.sequences[0].frameCount = 2;
    setPokemonMultiCellAnimation(project, 1, "front", multiAnimation);

    const multiCells = getPokemonMultiCells(project, 1, "front");
    multiCells.cells[0].cellAnimationCount = 2;
    multiCells.cells[0].nodes[0].cellAnimationIndex = 1;
    setPokemonMultiCells(project, 1, "front", multiCells);

    const cellBank = getPokemonCellBank(project, 1, "front");
    cellBank.cells[0].oams[0].x = 4;
    setPokemonCellBank(project, 1, "front", cellBank);

    const rigCells = getRigCells(project, 1, "front");
    rigCells.flags = new Uint8Array([1, 2, 3, 4, 5, 6]);
    replaceRigCells(project, 1, "front", rigCells);

    expect(getPokemonAnimation(project, 1, "front").sequences[0].frames.map((frame) => frame.duration)).toEqual([2, 4, 6]);
    expect(getPokemonMultiCellAnimation(project, 1, "front").sequences[0].frames.map((frame) => frame.cellIndex)).toEqual([0, 1]);
    expect(getPokemonMultiCells(project, 1, "front").cells[0].nodes[0].cellAnimationIndex).toBe(1);
    expect(getPokemonCellBank(project, 1, "front").cells[0].oams[0].x).toBe(4);
    expect(getRigCells(project, 1, "front").flags).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(project.narcs.pokemon_sprites!.dirty.has(25)).toBe(true);
    expect(project.narcs.pokemon_sprites!.dirty.has(26)).toBe(true);
    expect(project.narcs.pokemon_sprites!.dirty.has(27)).toBe(true);

    const invalid = getPokemonAnimation(project, 1, "front");
    invalid.sequences[0].frames[0].cellIndex = 99;
    expect(() => setPokemonAnimation(project, 1, "front", invalid)).toThrow(/missing NCER cell/u);
  });

  it("packages flexible custom sprite bundles with optional images and arbitrary files", () => {
    const bundle = packagePokemonCustomSpriteBundle({
      side: "back",
      frontSpritePng: new Uint8Array([1, 2, 3]),
      backRigPng: new Uint8Array([4, 5, 6]),
      normalPalettePng: new Uint8Array([7, 8, 9]),
      files: {
        0: new Uint8Array([10]),
        13: new Uint8Array([11, 12]),
        17: new Uint8Array([13]),
      },
    });

    const parsed = parsePokemonCustomSpriteBundle(bundle);

    expect(parsed.side).toBe("back");
    expect(parsed.frontSpritePng).toEqual(new Uint8Array([1, 2, 3]));
    expect(parsed.backRigPng).toEqual(new Uint8Array([4, 5, 6]));
    expect(parsed.normalPalettePng).toEqual(new Uint8Array([7, 8, 9]));
    expect(parsed.files?.[0]).toEqual(new Uint8Array([10]));
    expect(parsed.files?.[13]).toEqual(new Uint8Array([11, 12]));
    expect(parsed.files?.[17]).toEqual(new Uint8Array([13]));
  });
});

function makeProject(): ProjectState {
  const formats = getNarcFormats("BW2");
  const personal: Uint8Array[] = [
    new Uint8Array(formats.personal!.reduce((sum, [size]) => sum + size, 0)),
    packRows(formats.personal!, [{ num_forms: 2, form: 3 }]),
  ];
  const spriteFiles: Uint8Array[] = Array.from({ length: 40 }, () => new Uint8Array());
  for (let i = 20; i < 40; i += 1) spriteFiles[i] = new Uint8Array([i]);
  spriteFiles[20] = makeCompressedSprite();
  spriteFiles[22] = makeCompressedRig();
  spriteFiles[24] = makeNcerFile();
  spriteFiles[25] = compressLz11Literal(makeNanrFile());
  spriteFiles[26] = buildPokemonMultiCellsFileFromParsed([
    {
      index: 0,
      cellAnimationCount: 2,
      nodes: [
        { sequenceNumber: 0, x: 0, y: 0, nodeAttr: 0x20, cellAnimationIndex: 0, playMode: 0, visible: true },
        { sequenceNumber: 0, x: 8, y: -8, nodeAttr: 0x120, cellAnimationIndex: 1, playMode: 0, visible: true },
      ],
    },
    { index: 1, cellAnimationCount: 1, nodes: [{ sequenceNumber: 0, x: 0, y: 0, nodeAttr: 0x20, cellAnimationIndex: 0, playMode: 0, visible: true }] },
  ]);
  spriteFiles[27] = buildPokemonAnimationFile({
    targetType: 2,
    frames: [[{ duration: 12, cellIndex: 0, x: 0, y: 0, rotation: 0, xScale: 1, yScale: 1 }]],
  });
  spriteFiles[28] = makeRigCellsFile();
  spriteFiles[29] = makeCompressedSprite();
  spriteFiles[31] = makeCompressedRig();
  spriteFiles[33] = makeNcerFile();
  spriteFiles[34] = compressLz11Literal(makeNanrTFile());
  spriteFiles[35] = spriteFiles[26].slice();
  spriteFiles[36] = spriteFiles[27].slice();
  spriteFiles[37] = makeRigCellsFile();
  spriteFiles[38] = makePaletteFile();
  spriteFiles[39] = makePaletteFile(true);

  const iconFiles: Uint8Array[] = Array.from({ length: 12 }, () => new Uint8Array());
  iconFiles[0] = makeIconPaletteFile();
  iconFiles[10] = makeIconFile();
  iconFiles[11] = makeIconFile();

  const arm9 = new Uint8Array(0x8c578 + 800);
  arm9.fill(17, 0x8c578, 0x8c578 + 16);

  return {
    session: {
      romName: "test",
      baseVersion: "W2",
      baseRom: "BW2",
      fairy: false,
      fileIds: { personal: 1, pokemon_sprites: 4, pokemon_icons: 7 },
      blacklist: [],
    },
    romInfo: { title: "test", idCode: "TEST", fileName: "test.nds", size: 0 },
    arm9,
    overlays: {},
    narcs: {
      personal: makeStore("personal", personal),
      pokemon_sprites: makeStore("pokemon_sprites", spriteFiles),
      pokemon_icons: makeStore("pokemon_icons", iconFiles),
    } as Partial<Record<NarcName, NarcStore>>,
    texts: { banks: { pokedex: ["None", "Bulbasaur"] } },
    formats,
    trpokInfo: [],
  };
}

function makeW2uProject(): ProjectState {
  const project = makeProject();
  const formats = getNarcFormats("BW2");
  const rowLength = formats.personal!.reduce((sum, [size]) => sum + size, 0);
  const personal = Array.from({ length: 1077 }, () => new Uint8Array(rowLength));
  personal[448] = new Uint8Array(packRows(formats.personal!, [{ form_id: 1076, num_forms: 2, form: 91 }]));
  personal[1076] = new Uint8Array(packRows(formats.personal!, [{ num_forms: 2 }]));
  project.narcs.personal = makeStore("personal", personal);
  project.texts.banks.pokedex![448] = "Lucario";

  const spriteFiles: Uint8Array[] = Array.from({ length: 815 * 20 + 20 }, () => new Uint8Array());
  const source = makeProject().narcs.pokemon_sprites!.rawFiles;
  for (let i = 0; i < 20; i += 1) spriteFiles[815 * 20 + i] = source[20 + i].slice();
  project.narcs.pokemon_sprites = makeStore("pokemon_sprites", spriteFiles);
  return project;
}

function makeStore(name: NarcName, rawFiles: Uint8Array[]): NarcStore {
  return {
    name,
    fileId: 1,
    sourcePath: "test",
    fileCount: rawFiles.length,
    rawFiles,
    records: new Map(),
    dirty: new Set(),
  };
}

function makeCompressedSprite(): Uint8Array {
  const out = new Uint8Array(48 + 64 * 144 / 2);
  out.fill(0x11, 48);
  return compressLz11Literal(out);
}

function makeCompressedRig(): Uint8Array {
  const out = new Uint8Array(48 + 256 * 128 / 2);
  out.fill(0x11, 48);
  return compressLz11Literal(out);
}

function makeCompressedRigWithHeader(width: number, height: number): Uint8Array {
  const dataSize = width * height / 2;
  const out = new Uint8Array(48 + dataSize);
  out.set([...("RGCN")].map((char) => char.charCodeAt(0)), 0);
  writeU16(out, 4, 0xfffe);
  writeU16(out, 6, 1);
  writeU32(out, 8, out.length);
  writeU16(out, 0x0c, 0x10);
  writeU16(out, 0x0e, 1);
  out.set([...("RAHC")].map((char) => char.charCodeAt(0)), 0x10);
  writeU32(out, 0x14, 0x20 + dataSize);
  writeU16(out, 0x18, height / 8);
  writeU16(out, 0x1a, width / 8);
  writeU32(out, 0x1c, 3);
  writeU32(out, 0x20, 0);
  writeU32(out, 0x24, 1);
  writeU32(out, 0x28, dataSize);
  writeU32(out, 0x2c, 24);
  out.fill(0x11, 48);
  return compressLz11Literal(out);
}

function makePaletteFile(shiny = false): Uint8Array {
  const out = new Uint8Array(72);
  for (let i = 0; i < 16; i += 1) writeU16(out, 40 + i * 2, rgb555(shiny ? i * 2 : i, shiny ? i : i * 2, i));
  return out;
}

function makeIconPaletteFile(): Uint8Array {
  const out = new Uint8Array(40 + 32 * 3);
  for (let palette = 0; palette < 3; palette += 1) {
    for (let i = 0; i < 16; i += 1) writeU16(out, 40 + palette * 32 + i * 2, rgb555(i, i, i));
  }
  return out;
}

function makeIconFile(): Uint8Array {
  const out = new Uint8Array(48 + 32 * 64 / 2);
  out.fill(0x11, 48);
  return out;
}

function makeRigCellsFile(): Uint8Array {
  const out = new Uint8Array(12 + 48 + 4);
  out[0] = 1;
  writeS32(out, 20, 16 * 0x1000);
  writeS32(out, 24, 16 * 0x1000);
  return out;
}

function makeNanrFile(): Uint8Array {
  const out = new Uint8Array(0x70);
  out.set(new TextEncoder().encode("RNAN"), 0);
  out[4] = 0xff;
  out[5] = 0xfe;
  out[7] = 1;
  writeU32(out, 8, out.length);
  writeU16(out, 0x0c, 0x10);
  writeU16(out, 0x0e, 1);
  out.set(new TextEncoder().encode("KNBA"), 0x10);
  writeU32(out, 0x14, out.length - 0x10);
  const abnk = 0x18;
  writeU16(out, abnk, 1);
  writeU16(out, abnk + 2, 2);
  writeU32(out, abnk + 4, 0x18);
  writeU32(out, abnk + 8, 0x28);
  writeU32(out, abnk + 0x0c, 0x38);
  const sequence = abnk + 0x18;
  writeU16(out, sequence, 2);
  writeU32(out, sequence + 4, 1 | (1 << 16));
  writeU32(out, sequence + 8, 2);
  writeU32(out, sequence + 0x0c, 0);
  const frames = abnk + 0x28;
  writeU16(out, frames + 4, 3);
  writeU32(out, frames + 8, 0x10);
  writeU16(out, frames + 0x0c, 4);
  const anim = abnk + 0x38;
  writeS32(out, anim + 4, 0x1000);
  writeS32(out, anim + 8, 0x1000);
  writeU16(out, anim + 0x10, 0);
  writeU16(out, anim + 0x12, 0x4000);
  writeS32(out, anim + 0x14, 0x1800);
  writeS32(out, anim + 0x18, 0x0800);
  writeS16(out, anim + 0x1c, 12);
  writeS16(out, anim + 0x1e, -8);
  return out;
}

function makeNanrTFile(): Uint8Array {
  const out = new Uint8Array(0x60);
  out.set(new TextEncoder().encode("RNAN"), 0);
  out[4] = 0xff;
  out[5] = 0xfe;
  out[7] = 1;
  writeU32(out, 8, out.length);
  writeU16(out, 0x0c, 0x10);
  writeU16(out, 0x0e, 1);
  out.set(new TextEncoder().encode("KNBA"), 0x10);
  writeU32(out, 0x14, out.length - 0x10);
  const abnk = 0x18;
  writeU16(out, abnk, 1);
  writeU16(out, abnk + 2, 2);
  writeU32(out, abnk + 4, 0x18);
  writeU32(out, abnk + 8, 0x28);
  writeU32(out, abnk + 0x0c, 0x38);
  const sequence = abnk + 0x18;
  writeU16(out, sequence, 2);
  writeU32(out, sequence + 4, 2 | (1 << 16));
  writeU32(out, sequence + 8, 2);
  writeU32(out, sequence + 0x0c, 0);
  const frames = abnk + 0x28;
  writeU16(out, frames + 4, 3);
  writeU32(out, frames + 8, 8);
  writeU16(out, frames + 0x0c, 5);
  const anim = abnk + 0x38;
  writeU16(out, anim, 0);
  writeS16(out, anim + 4, 2);
  writeS16(out, anim + 6, 3);
  writeU16(out, anim + 8, 0);
  writeS16(out, anim + 12, 6);
  writeS16(out, anim + 14, -4);
  return out;
}

function makeNcerFile(): Uint8Array {
  const out = new Uint8Array(0x44);
  out.set(new TextEncoder().encode("RECN"), 0);
  out[4] = 0xff;
  out[5] = 0xfe;
  out[7] = 1;
  writeU32(out, 8, out.length);
  writeU16(out, 0x0c, 0x10);
  writeU16(out, 0x0e, 1);
  out.set(new TextEncoder().encode("KBEC"), 0x10);
  writeU32(out, 0x14, out.length - 0x10);
  const cebk = 0x18;
  writeU16(out, cebk, 1);
  writeU16(out, cebk + 2, 1);
  writeU32(out, cebk + 4, 0x10);
  writeU32(out, cebk + 8, 0);
  const cell = cebk + 0x10;
  writeU16(out, cell, 2);
  writeU32(out, cell + 4, 0);
  writeS16(out, cell + 8, 24);
  writeS16(out, cell + 10, 32);
  writeS16(out, cell + 12, -8);
  writeS16(out, cell + 14, -16);
  const oam = cell + 0x10;
  writeU16(out, oam, 0);
  writeU16(out, oam + 2, 1 << 14);
  writeU16(out, oam + 4, 3 | (2 << 12));
  writeU16(out, oam + 6, 0xf0 | (1 << 14));
  writeU16(out, oam + 8, 0x1f8 | (1 << 12));
  writeU16(out, oam + 10, 10 | (1 << 12));
  return out;
}

function packRows(format: FieldSpec[], rows: Array<Record<string, number>>): Uint8Array {
  const rowLength = format.reduce((sum, [size]) => sum + size, 0);
  const out = new Uint8Array(rowLength * rows.length);
  rows.forEach((row, rowIndex) => {
    let offset = rowIndex * rowLength;
    for (const [size, field] of format) {
      writeInt(out, offset, size, row[field] ?? 0);
      offset += size;
    }
  });
  return out;
}

function rgb555(r: number, g: number, b: number): number {
  return r | (g << 5) | (b << 10);
}

function writeU16(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
}

function writeS32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

function writeS16(out: Uint8Array, offset: number, value: number): void {
  writeU16(out, offset, value & 0xffff);
}

function writeU32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

function writeInt(out: Uint8Array, offset: number, size: number, value: number): void {
  for (let i = 0; i < size; i += 1) out[offset + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
}
