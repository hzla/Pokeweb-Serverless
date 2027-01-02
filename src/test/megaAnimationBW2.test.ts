import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import megaManifest from "../assets/codeinjection/megaEvolutionManifest.json";
import profile from "../assets/codeinjection/guidedParticles.json";
import { exportModifiedRom } from "../pokeweb/exportRom";
import fracture from "../../runtime/mega-evolution/content/fractures.json";
import animation from "../assets/data/megaAnimationBW2.json";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { installCodeInjectionPatch } from "../pokeweb/codeInjectionInstall";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { MEGA_CONTENT, megaAnimationChoice, primalAudioDraft, stageMegaAnimation, stageMegaAnimationChoice, stageMegaAnimationUpgrade, stageOriginalMegaAnimation, stagePrimalAnimations, stageRestoreMegaAnimation } from "../pokeweb/megaContentModel";
import { buildMoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { prepareMegaPreview } from "../pokeweb/megaParticlePreview";
import { extractMoveAnimationSoundCues } from "../ui/moveAnimationTimelineAudio";
import { encodeGen5TextBank, type Gen5TextEntry } from "../pokeweb/text";
import { getTextBank } from "../pokeweb/textModel";
import { decodeRecord } from "../pokeweb/projectStore";
import { addMegaRoute, updateMegaRoute } from "../pokeweb/megaEditorModel";
import { renderPokemonMegaSection } from "../ui/pokemonMegaPanel";
import { megaRouteAnimation, writeMegaEvolutionTable } from "../pokeweb/megaEvolutionModel";
import { decompileMoveAnimationBytes, getMegaAnimationTargetInfo, getMoveAnimationParticleIds, parseMoveAnimationScript } from "../pokeweb/moveAnimationModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive } from "../pokeweb/nitroSpa";
import { PMC_OVERLAY_ID_PATH } from "../pokeweb/pmcModel";
import { makePaddedRom } from "./fixtures/projectRom";

const zip = new Uint8Array(readFileSync(new URL("../assets/mega/megaAnimationBW2.zip", import.meta.url)));
const originalZip = new Uint8Array(readFileSync(new URL("../assets/mega/megaContent.zip", import.meta.url)));
const files = unzipSync(zip);
const resources = Object.values(MEGA_CONTENT.animation.particles).map(name => files[name]);
const currentRuntime = megaManifest.games.W2.runtimeVersion;
const previous = { animationMove: 0x231, revealFrame: 173 };
const oldScript = Uint8Array.of(1, 2, 3, 4);
function narc(bytes: Uint8Array) {
  const archive = new NARC();
  archive.files = [bytes];
  return archive.save();
}
async function existingProject(expanded: boolean) {
  const rom = new NintendoDSRom(makePaddedRom("IRDO", narc(resources[0])));
  const texts = new NARC();
  texts.files = Array.from({ length: 488 }, () => new Uint8Array());
  for (const id of [17, 18, 19, 374, 375, 487]) {
    texts.files[id] = encodeGen5TextBank(Array.from({ length: id < 20 ? 3 : 171 },
      (_, i): Gen5TextEntry => [`0_${i}`, `Existing ${i}`, 0]));
  }
  rom.files[rom.filenames.idOf("a/0/0/2")!] = texts.save();
  const personal = new NARC();
  personal.files = Array.from({ length: 702 }, () => new Uint8Array(76));
  for (const [species, target, ability] of [[382, 700, 2], [383, 701, 70]]) {
    const source = personal.files[species];
    source[32] = 2;
    source[24] = ability;
    new DataView(source.buffer).setUint16(28, target, true);
    personal.files[target][24] = ability;
  }
  personal.files[448][32] = 2;
  personal.files[701][26] = 99; // edited hidden ability
  rom.files[rom.filenames.idOf("a/0/1/6")!] = personal.save();
  const dll = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
  const source = rom.save({
    addedFiles: [
      { path: "a/0/6/5", bytes: narc(oldScript) },
      { path: "a/0/6/6", bytes: narc(oldScript) },
      { path: PMC_OVERLAY_ID_PATH, bytes: new TextEncoder().encode("344") },
      {
        path: "patches/PokewebMegaW2.dll", bytes: writeMegaEvolutionTable(dll, {
          ...previous, version: 4, routes: [], messages: { reacting: 0, evolved: 0, wish: 0 }, autoFoes: true,
        })
      },
    ]
  });
  const project = await loadProjectFromRomBytes(source, "test.nds", { selectedNarcs: ["battle_animations", "move_animations", "move_spas", "personal"] });
  if (expanded) project.patches = { dirtyOverlayIds: [], applied: { moveExpansion: true } };
  return project;
}

afterEach(() => vi.unstubAllGlobals());

describe("BW2 Mega animation", () => {
  it.each([false, true])("can start with the original bundle and export its script, SPAs and reveal with expansion %s", async expanded => {
    const project = await existingProject(expanded);
    project.codeInjection!.megaEvolution!.animationMove = 0;
    vi.stubGlobal("fetch", async (url: URL) => {
      expect(String(url)).toContain("megaContent.zip");
      return new Response(originalZip.slice());
    });
    const id = await installCodeInjectionPatch(project, p => stageMegaAnimationChoice(p, "original"));
    const selected = project.codeInjection!.megaEvolution!;
    expect(megaAnimationChoice(selected)).toBe("original");
    expect(selected.originalAnimation?.previous).toBeUndefined();
    expect(selected.revealFrame).toBe(244);
    const target = getMegaAnimationTargetInfo(project, id)!;
    expect(target.storeName).toBe(expanded ? "move_animations" : "battle_animations");
    const script = project.narcs[target.storeName]!.rawFiles[target.index];
    const original = unzipSync(originalZip);
    const ids = (data: Uint8Array) => getMoveAnimationParticleIds(decompileMoveAnimationBytes(data));
    const expected = ids(original[MEGA_CONTENT.animation.script]);
    expect(ids(script)).toHaveLength(5);
    ids(script).forEach((bank, i) => {
      expect(project.narcs.move_spas!.rawFiles[bank]).toEqual(original[MEGA_CONTENT.animation.particles[expected[i]]]);
    });
    expect(await installCodeInjectionPatch(project, stageMegaAnimation)).toBe(id);
    const reopened = await loadProjectFromRomBytes(await exportModifiedRom(project), "original.nds", { selectedNarcs: [target.storeName, "move_spas"] });
    expect(reopened.codeInjection!.megaEvolution).toMatchObject({ animationMove: id, revealFrame: 244 });
    expect(reopened.narcs[target.storeName]!.rawFiles[target.index]).toEqual(script);
  });

  it("switches without losing edited effects, earlier rollback history or the separate Primal pair", async () => {
    const project = await existingProject(false);
    const current = () => project.codeInjection!.megaEvolution!;
    const select = (choice: "original" | "enhanced") => installCodeInjectionPatch(project, p => stageMegaAnimationChoice(p, choice));
    vi.stubGlobal("fetch", async (url: URL) => new Response((String(url).endsWith("megaContent.zip") ? originalZip : zip).slice()));
    expect(megaAnimationChoice(current())).toBeUndefined();
    const enhanced = await select("enhanced");
    const target = getMegaAnimationTargetInfo(project, enhanced)!;
    const getScript = () => project.narcs[target.storeName]!.rawFiles[target.index];
    getScript()[getScript().length - 1] ^= 1;
    const edited = getScript().slice();
    const pair = { alpha: 698, omega: 699, revealFrame: 198 };
    current().primalAnimations = pair;
    const original = await select("original");
    const count = project.narcs.move_spas!.fileCount;
    expect(original).not.toBe(enhanced);
    expect(await select("enhanced")).toBe(enhanced);
    expect(getScript()).toEqual(edited);
    expect(await select("original")).toBe(original);
    expect(project.narcs.move_spas!.fileCount).toBe(count);
    expect(await installCodeInjectionPatch(project, stageRestoreMegaAnimation)).toBe(enhanced);
    expect(current().revealFrame).toBe(animation.revealFrame);
    expect(await installCodeInjectionPatch(project, stageRestoreMegaAnimation)).toBe(previous.animationMove);
    expect(current()).toMatchObject({ ...previous, primalAnimations: pair });
  });

  it("keeps the current effect on a failed original bundle download", async () => {
    const project = await existingProject(false);
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.of(0)));
    await expect(installCodeInjectionPatch(project, stageOriginalMegaAnimation)).rejects.toThrow(/invalid/);
    expect(project.codeInjection!.megaEvolution).toMatchObject(previous);
    expect(project.narcs.move_spas!.fileCount).toBe(1);
  });

  it("ships indexed textures and native emitters within the stock managers", () => {
    expect(createHash("sha256").update(zip).digest("hex")).toBe(animation.zipSha256);
    for (const bytes of resources) {
      expect(getGen5BattleSpaWorkspaceBytes(bytes)).toBeLessThanOrEqual(18432);
      const bank = parseSpaArchive(bytes);
      expect(bank.warnings).toEqual([]);
      expect(bank.resources.length).toBeLessThanOrEqual(24);
      let parents = 0;
      for (const r of bank.resources) {
        expect(r.childResource).toBeUndefined();
        parents += Math.ceil(r.emitterLifeFrames / r.emissionIntervalFrames) * r.emissionCount;
        for (const id of [r.textureIndex, ...r.texAnim?.textures ?? []]) {
          expect([1, 6]).toContain(bank.textures[id].format);
        }
      }
      expect(parents).toBeLessThanOrEqual(200);
    }
  });

  it("keeps the solid shell and burst in distinct palette bands", () => {
    function visibleColors(bank: number, texture: number) {
      const { rgba } = parseSpaArchive(resources[bank]).textures[texture];
      const colors = new Set<number>();
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3]) colors.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
      }
      return colors.size;
    }
    // Five body shades plus the edge and specular accents.
    expect(visibleColors(1, 1)).toBe(10);
    expect(visibleColors(3, 0)).toBe(4);
  });

  it("reserves motion tags for the casing slices, paint strokes, highlights and sparks", () => {
    const guided = resources.flatMap(bytes => parseSpaArchive(bytes).resources).flatMap(r => {
      const tag = new DataView(r.rawHeader!.slice().buffer).getUint32(84, true);
      if ((tag >>> 8) !== 0x4d47a1) return [];
      expect(r.emitterLifeFrames).toBe(1);
      expect(r.scaleAnimDir).toBe(1);
      const kind = tag & 255;
      if (kind === 11) expect(r.emissionCount).toBe(21);
      if (kind === 13) {
        expect(r.emissionCount).toBe(128);
        expect(r.texAnim).toMatchObject({ textureCount: 4, randomizeInit: true });
        expect(r.startDelayFrames).toBe(79);
      }
      if (kind === 15) {
        expect(r.emissionCount).toBe(48);
        expect(r.startDelayFrames).toBe(101);
      }
      if (kind === 26) {
        expect(r.emissionCount).toBe(30);
        expect(r.startDelayFrames).toBe(3);
      }
      if (kind < 6) {
        expect(r.texAnim).toMatchObject({ textureCount: 4, randomizeInit: true });
        expect(r.emissionCount % 4).toBe(0);
      }
      return [kind];
    });
    expect(guided.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34]);
  });

  it("emits the surface paint first so SPL blends it over both pearl phases", () => {
    const shell = parseSpaArchive(resources[1]);
    const paint = shell.resources.findIndex(r => new DataView(r.rawHeader!.slice().buffer).getUint32(84, true) === 0x4d47a10d);
    const script = parseMoveAnimationScript(decompileMoveAnimationBytes(files["animation/script.bin"]));
    const order = script.scripts.get(script.headerLabels[0])!
      .filter(command => command.name === "DoSPAAnimation" && command.params[0] === 767)
      .map(command => command.params[1]);
    expect(paint).toBeGreaterThan(1);
    expect(order.slice(0, 3)).toEqual([paint, 0, 1]);
    expect(new Set(order).size).toBe(shell.resources.length);
  });

  it.each([[4, undefined], [5, 2], [6, 3], [7, 4], [8, 5], [8, 6], [8, 7], [9, 7], [10, 7]] as const)("upgrades BW2 runtime v%i and effect revision %s, preserving the old selection", async (version, revision) => {
    const project = await existingProject(false);
    const old = project.codeInjection!.megaEvolution!;
    old.version = version;
    old.bw2Animation = { effectId: old.animationMove, revision };
    const runtime = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
    vi.stubGlobal("fetch", async (url: URL) => new Response(String(url).endsWith(".dll") ? runtime.slice() : zip.slice()));
    await installCodeInjectionPatch(project, stageMegaAnimationUpgrade);
    expect(project.codeInjection!.megaEvolution).toMatchObject({
      version: currentRuntime, bw2Animation: { revision: animation.revision, previous }
    });
    await installCodeInjectionPatch(project, stageRestoreMegaAnimation);
    expect(project.codeInjection!.megaEvolution).toMatchObject({ version: currentRuntime, ...previous });
  });

  it("keeps the shell and all fracture layers on a shared clock until the burst", () => {
    const layers = new Map(resources.flatMap(bytes => parseSpaArchive(bytes).resources).map(r =>
      [new DataView(r.rawHeader!.slice().buffer).getUint32(84, true), r] as const));
    for (let kind = 16; kind <= 25; kind++) {
      expect(layers.get(0x4d47a100 + kind)).toMatchObject({
        startDelayFrames: fracture.start * 2 - 17, particleLifeFrames: (fracture.burst - fracture.start) * 2 - fracture.refreshTicks
      });
    }
    const face = layers.get(0x4d47a110)!;
    expect(face.texAnim).toMatchObject({ textureCount: 4, randomizeInit: true });
    expect(new Set(face.texAnim!.textures.slice(0, 4)).size).toBe(4);
    expect(face.scaleAnim).toBeUndefined();
    const segmentCount = fracture.lines.reduce((total, line) => total + line.points.length - 1, 0);
    expect(layers.get(0x4d47a113)!.emissionCount).toBe(segmentCount);
    expect(fracture.hits.map(t => 2 * t)).toEqual([190, 248, 272]);
    expect(animation.revealFrame).toBeGreaterThan(fracture.start * 2);
    expect(animation.revealFrame).toBeLessThan(fracture.hits[1] * 2);
    for (const line of fracture.lines) {
      expect(line.stage).toBeGreaterThanOrEqual(1);
      expect(line.stage).toBeLessThanOrEqual(fracture.hits.length);
      for (const [x, y] of line.points) expect(Math.hypot(x, y)).toBeLessThan(1);
    }
  });

  it("ties the flash, peeling arcs and crest trails to the same rupture as the palette reveal", () => {
    const banks = resources.map(bytes => parseSpaArchive(bytes));
    const layers = new Map(banks.flatMap(bank => bank.resources).map(r =>
      [new DataView(r.rawHeader!.slice().buffer).getUint32(84, true) - 0x4d47a100, r] as const));
    const rupture = layers.get(16)!;
    const pop = rupture.startDelayFrames + rupture.particleLifeFrames;
    const flash = layers.get(33)!;
    expect(banks[3].resources).toEqual([flash]);
    expect(flash.startDelayFrames).toBe(pop - 1);
    expect(flash.alphaAnim).toMatchObject({ mid: 1, end: 0 });
    for (const [kind, count] of [[27, 1], [28, 44], [29, 32], [30, 14], [31, 1], [32, 42], [34, 2]]) {
      expect(layers.get(kind)).toMatchObject({ startDelayFrames: pop, emissionCount: count, baseAlpha: 0 });
    }
    expect(layers.get(32)!.particleLifeFrames).toBe(layers.get(34)!.particleLifeFrames);
    const script = decompileMoveAnimationBytes(files["animation/script.bin"]);
    const white = script.indexOf("ChangeSpriteColor ATTACKER, 16, 16, 0, 31, 31, 31");
    const show = script.indexOf("ToggleSpriteVisibility ATTACKER, OFF");
    const restore = script.indexOf("ChangeSpriteColor ATTACKER, 16, 0, 0, 31, 31, 31");
    expect(white).toBeGreaterThan(0);
    expect(show).toBeGreaterThan(white);
    expect(restore).toBeGreaterThan(show);
  });

  it.each([false, true])("keeps custom data and supports rollback with Move Expansion %s", async expanded => {
    const project = await existingProject(expanded);
    const install = (stage: typeof stageMegaAnimation) => installCodeInjectionPatch(project, stage);
    const current = () => project.codeInjection!.megaEvolution!;
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.of(0)));
    expect(await install(stageMegaAnimation)).toBe(previous.animationMove);
    await expect(install(stageMegaAnimationUpgrade)).rejects.toThrow(/invalid/);
    expect(current()).toMatchObject(previous);
    expect(project.narcs.move_spas!.fileCount).toBe(1);
    vi.stubGlobal("fetch", async () => new Response(zip.slice()));
    const id = await install(stageMegaAnimationUpgrade);
    expect(id).toBe(expanded ? 1115 : 0x232);
    expect(current()).toMatchObject({ animationMove: id, revealFrame: animation.revealFrame, bw2Animation: { previous } });
    const target = getMegaAnimationTargetInfo(project, id)!;
    const store = project.narcs[target.storeName]!;
    const count = store.fileCount;
    const text = decompileMoveAnimationBytes(store.rawFiles[target.index]);
    const script = parseMoveAnimationScript(text);
    const loaded = new Set<number>();
    for (const command of script.scripts.get(script.headerLabels[0])!) {
      const [bank, emitter] = command.params;
      if (command.name === "LoadSPA") loaded.add(bank);
      if (["DoSPAAnimation", "DoSPAAnimation2"].includes(command.name)) {
        expect(loaded.has(bank)).toBe(true);
        expect(parseSpaArchive(project.narcs.move_spas!.rawFiles[bank]).resources[emitter]).toBeDefined();
      }
    }
    expect(loaded.size).toBe(5);
    expect(await install(stageMegaAnimationUpgrade)).toBe(id);
    expect(await install(stageRestoreMegaAnimation)).toBe(previous.animationMove);
    expect(current()).toMatchObject(previous);
    expect(await install(stageMegaAnimationUpgrade)).toBe(id);
    expect(project.narcs[target.storeName]!.fileCount).toBe(count);
    expect(project.narcs.move_spas!.fileCount).toBe(5);
    expect(project.narcs.move_spas!.rawFiles[0]).toEqual(resources[0]);
    expect(project.narcs.battle_animations!.rawFiles[0]).toEqual(oldScript);
  });
});

const primalZip = new Uint8Array(readFileSync(new URL("../assets/mega/primalAnimationsBW2.zip", import.meta.url)));
const guided = new Uint8Array(readFileSync(new URL("../assets/codeinjection/shell/GuidedParticlesW2.dll", import.meta.url)));

async function primalProject(expanded: boolean) {
  const project = await existingProject(expanded);
  const site = profile.W2.site - 0x02004000;
  project.arm9 = new Uint8Array(site + 4);
  project.arm9.set(Buffer.from(profile.W2.bytes, "hex"), site);
  vi.stubGlobal("fetch", async (url: URL) => new Response(String(url).endsWith("GuidedParticlesW2.dll") ? guided.slice() : primalZip.slice()));
  return project;
}

describe("Primal Reversion", () => {
  it.each([false, true])("remaps two local bank sets, preserving custom Mega scripts, with Move Expansion %s", async expanded => {
    const project = await primalProject(expanded);
    const first = expanded ? 1115 : 0x232;
    const pair = await installCodeInjectionPatch(project, stagePrimalAnimations);
    expect(pair).toEqual({ alpha: first, omega: first + 1, revealFrame: 198 });
    expect(project.codeInjection!.megaEvolution).toMatchObject(previous);
    expect(project.narcs.battle_animations!.rawFiles[0]).toEqual(oldScript);
    expect(project.fileSystem?.additions?.["patches/GuidedParticlesW2.dll"]).toEqual(guided);
    const bundle = unzipSync(primalZip);
    for (const [folder, id] of [["Kyogre", pair.alpha], ["Groudon", pair.omega]] as const) {
      const target = getMegaAnimationTargetInfo(project, id)!;
      expect(target.storeName).toBe(expanded ? "move_animations" : "battle_animations");
      const text = decompileMoveAnimationBytes(project.narcs[target.storeName]!.rawFiles[target.index]);
      const ids = getMoveAnimationParticleIds(text);
      expect(ids).toHaveLength(5);
      const style = folder === "Kyogre" ? "alpha" : "omega";
      const silent = text.replace(/^Play(?:Sound|PokemonCry) .*\n/gm, "").replace("Wait 130\n", "Wait 131\n");
      expect(await primalAudioDraft(style, silent)).toBe(text);
      expect(await primalAudioDraft(style, silent.replace("Wait 131", "Wait 100"))).toBeUndefined();
      expect(await primalAudioDraft(style, text)).toBeUndefined();
      for (const [index, bank] of ids.entries()) {
        const bytes = project.narcs.move_spas!.rawFiles[bank];
        expect(bytes).toEqual(bundle[`${folder}/spa_${744 + index}.spa`]);
        expect(getGen5BattleSpaWorkspaceBytes(bytes)).toBeLessThanOrEqual(0x4800);
        expect(parseSpaArchive(bytes).resources.some(r => r.shell)).toBe(true);
      }
      const script = parseMoveAnimationScript(text);
      for (const cmd of script.scripts.get(script.headerLabels[0])!) {
        if (cmd.name.startsWith("DoSPAAnimation")) expect(ids).toContain(cmd.params[0]);
      }
    }
    expect(await installCodeInjectionPatch(project, stagePrimalAnimations)).toEqual(pair);
    expect(project.narcs.move_spas!.fileCount).toBe(11);
    const opened = await loadProjectFromRomBytes(await exportModifiedRom(project), "saved.nds", { selectedNarcs: ["move_spas"] });
    expect(opened.codeInjection!.megaEvolution?.primalAnimations).toEqual(pair);
    expect(opened.narcs.move_spas!.fileCount).toBe(11);
  });

  it("times the native sound effects to the shell and plays the attacker's cry once after shattering", async () => {
    const project = await primalProject(true);
    const pair = await installCodeInjectionPatch(project, stagePrimalAnimations);
    const wasm = new WebAssembly.Module(new Uint8Array(readFileSync(new URL("../assets/codeinjection/guidedParticles.wasm", import.meta.url))));
    for (const [style, species, element, burst] of [["alpha", 382, 1819, 1511], ["omega", 383, 1425, 1683]] as const) {
      const target = getMegaAnimationTargetInfo(project, pair[style])!;
      const text = decompileMoveAnimationBytes(project.narcs[target.storeName]!.rawFiles[target.index]);
      const preview = await buildMoveAnimationPreview(project, -1, text, {
        loadSpaArchive: async (_, id) => parseSpaArchive(project.narcs.move_spas!.rawFiles[id]),
      });
      await prepareMegaPreview(project, preview, wasm, style);
      const first = preview.timeline.find(event => event.resourceId !== undefined)!.frame;
      const cues = extractMoveAnimationSoundCues(preview.timeline, species);
      expect(cues.slice(0, -1).map(cue => cue.frame - first)).toEqual([0, 5, 37, 73, 76, 113, 149, 184, 203, 211, 231, 233]);
      expect(cues[3].sequenceId).toBe(element);
      expect(cues[10].sequenceId).toBe(1940);
      expect(cues[11].sequenceId).toBe(burst);
      expect(cues[12]).toMatchObject({ crySpeciesId: species, volume: 127, pitch: 0 });
      expect(cues[12].frame).toBeGreaterThan(cues[11].frame);
      expect(cues[12].frame).toBeLessThan(preview.frameCount);
    }
  });

  it("adds named Primal abilities, preserves custom slots and routes the post-reveal nickname by side", async () => {
    const project = await primalProject(false);
    await installCodeInjectionPatch(project, stagePrimalAnimations);
    const weather = project.codeInjection!.megaEvolution!.primalWeather!;
    expect(weather).toEqual({ primordialSea: 171, desolateLand: 172, announcement: 3, messages: 3 });
    const announcement = getTextBank(project, "message_texts", 18).slice(3).map(entry => entry[1]);
    expect(announcement[0]).toBe("VAR(258, 0)'s Primal Reversion!");
    expect(announcement[2]).toBe("The opposing VAR(258, 0)'s\\nPrimal Reversion!");
    expect(getTextBank(project, "message_texts", 19)[3][1]).toBe("It reverted to its primal state!");
    addMegaRoute(project, { species: 382, sourceForm: 0, targetForm: 1, trigger: 535 });
    addMegaRoute(project, { species: 383, sourceForm: 0, targetForm: 1, trigger: 534 });
    await installCodeInjectionPatch(project, stagePrimalAnimations);
    const reopened = await loadProjectFromRomBytes(await exportModifiedRom(project), "primal.nds", { selectedNarcs: ["personal", "message_texts"] });
    expect(reopened.codeInjection!.megaEvolution!.primalWeather).toEqual(weather);
    expect(getTextBank(reopened, "message_texts", 18)).toHaveLength(6);
    for (const bank of [374, 487]) {
      expect(getTextBank(reopened, "message_texts", bank).slice(170).map(e => e[1])).toEqual(["Existing 170", "Primordial Sea", "Desolate Land"]);
    }
    const raw = (id: number) => decodeRecord(reopened, "personal", id).raw;
    expect(raw(382)?.ability_1).toBe(2);
    expect(raw(383)?.ability_1).toBe(70);
    expect(raw(700)).toMatchObject({ ability_1: 171, ability_2: 171, ability_3: 171 });
    expect(raw(701)).toMatchObject({ ability_1: 172, ability_2: 172, ability_3: 99 });
  });

  it.each([9, 10, 11])("adds weather to a v%i project without reinstalling its Primal effects", async (version) => {
    const project = await primalProject(false);
    const pair = await installCodeInjectionPatch(project, stagePrimalAnimations);
    const old = project.codeInjection!.megaEvolution!;
    old.version = version;
    delete old.primalWeather;
    old.routes = [{ species: 383, trigger: 534, sourceForm: 0, targetForm: 1 }];
    const runtime = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
    vi.stubGlobal("fetch", async (url: URL) => {
      expect(String(url)).toMatch(/PokewebMegaW2.dll$/);
      return new Response(runtime.slice());
    });
    expect(await installCodeInjectionPatch(project, stagePrimalAnimations)).toEqual(pair);
    expect(project.codeInjection!.megaEvolution).toMatchObject({ version: currentRuntime, ...previous, routes: old.routes, primalAnimations: pair });
    expect(project.narcs.move_spas!.fileCount).toBe(11);
    expect(project.codeInjection!.megaEvolution!.primalWeather).toMatchObject({ desolateLand: 172, primordialSea: 171 });
    expect(decodeRecord(project, "personal", 701).raw).toMatchObject({ ability_1: 172, ability_3: 99 });
    expect(getTextBank(project, "message_texts", 18)).toHaveLength(6);
  });

  it("installs the messages and abilities on the first Orb route even with animations disabled", async () => {
    const project = await primalProject(false);
    project.codeInjection!.megaEvolution!.animationMove = 0;
    addMegaRoute(project, { species: 382, sourceForm: 0, targetForm: 1, trigger: 535 });
    expect(project.codeInjection!.megaEvolution).toMatchObject({ animationMove: 0, primalWeather: { primordialSea: 171 } });
    expect(decodeRecord(project, "personal", 700).raw?.ability_1).toBe(171);
  });

  it("rejects a full ability bank without overwriting another ability or adding effects", async () => {
    const project = await primalProject(false);
    project.texts.banks.abilities![255] = "Occupied";
    await expect(installCodeInjectionPatch(project, stagePrimalAnimations)).rejects.toThrow(/free ability IDs/);
    expect(project.texts.banks.abilities![255]).toBe("Occupied");
    expect(project.codeInjection!.megaEvolution!.primalWeather).toBeUndefined();
    expect(project.narcs.move_spas!.fileCount).toBe(1);
  });

  it("upgrades a runtime-only project, keeping any standard restoration separate from the Primal pair", async () => {
    const project = await primalProject(false);
    const old = project.codeInjection!.megaEvolution!;
    old.version = 8;
    old.animationMove = 0;
    old.routes = [{ species: 382, trigger: 535, sourceForm: 0, targetForm: 1 }];
    const runtime = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
    vi.stubGlobal("fetch", async (url: URL) => {
      const name = String(url).split("/").pop()!;
      const files = new Map([["PokewebMegaW2.dll", runtime], ["GuidedParticlesW2.dll", guided],
        ["megaAnimationBW2.zip", zip], ["primalAnimationsBW2.zip", primalZip]]);
      return new Response(files.get(name)!.slice());
    });
    const pair = await installCodeInjectionPatch(project, stagePrimalAnimations);
    expect(pair).toEqual({ alpha: 0x233, omega: 0x234, revealFrame: 198 });
    const config = project.codeInjection!.megaEvolution!;
    expect(config).toMatchObject({ version: currentRuntime, animationMove: 0x232, routes: old.routes });
    config.bw2Animation!.previous = previous;
    await installCodeInjectionPatch(project, stageRestoreMegaAnimation);
    expect(project.codeInjection!.megaEvolution).toMatchObject({ ...previous, primalAnimations: pair });
  });

  it("leaves the project untouched after a rejected particle controller or corrupt bundle", async () => {
    const project = await primalProject(false);
    const additions = project.fileSystem?.additions;
    project.arm9[profile.W2.site - 0x02004000] ^= 1;
    await expect(installCodeInjectionPatch(project, stagePrimalAnimations)).rejects.toThrow(/SPL draw/);
    project.arm9[profile.W2.site - 0x02004000] ^= 1;
    vi.stubGlobal("fetch", async () => new Response(guided.slice()));
    await expect(installCodeInjectionPatch(project, stagePrimalAnimations)).rejects.toThrow(/invalid/);
    expect(project.codeInjection!.megaEvolution!.primalAnimations).toBeUndefined();
    expect(project.narcs.move_spas!.fileCount).toBe(1);
    expect(project.fileSystem?.additions).toEqual(additions);
  });

  it("selects the species default, supports overrides and keeps them on unrelated edits", async () => {
    const project = await primalProject(false);
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=true" });
    const routes = [382, 383, 448].map(species => ({ species, sourceForm: 0, targetForm: 1, trigger: 1 }));
    expect(routes.map(megaRouteAnimation)).toEqual(["alpha", "omega", "mega"]);
    project.codeInjection!.megaEvolution!.routes = routes;
    await installCodeInjectionPatch(project, stagePrimalAnimations);
    updateMegaRoute(project, 0, { animation: "mega" });
    updateMegaRoute(project, 1, { animation: "alpha" });
    updateMegaRoute(project, 2, { animation: "omega", moveTrigger: true });
    updateMegaRoute(project, 2, { trigger: 2 });
    const opened = await loadProjectFromRomBytes(await exportModifiedRom(project), "test.nds", { selectedNarcs: [] });
    expect(opened.codeInjection!.megaEvolution!.routes.map(megaRouteAnimation)).toEqual(["mega", "alpha", "omega"]);
    expect(opened.codeInjection!.megaEvolution!.routes[2]).toMatchObject({ moveTrigger: true, trigger: 2 });
    vi.stubGlobal("location", { hostname: "example.invalid", search: "?okWithAI=false" });
    expect(renderPokemonMegaSection(project, 382)).toBe("");
    await expect(stagePrimalAnimations(project)).rejects.toThrow(/locked/);
    await expect(primalAudioDraft("alpha", "")).rejects.toThrow(/locked/);
  });
});
