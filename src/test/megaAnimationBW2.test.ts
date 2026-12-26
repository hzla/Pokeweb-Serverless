import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import fracture from "../../runtime/mega-evolution/content/fractures.json";
import animation from "../assets/data/megaAnimationBW2.json";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { installCodeInjectionPatch } from "../pokeweb/codeInjectionInstall";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { MEGA_CONTENT, stageMegaAnimation, stageMegaAnimationUpgrade, stageRestoreMegaAnimation } from "../pokeweb/megaContentModel";
import { writeMegaEvolutionTable } from "../pokeweb/megaEvolutionModel";
import { decompileMoveAnimationBytes, getMegaAnimationTargetInfo, parseMoveAnimationScript } from "../pokeweb/moveAnimationModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive } from "../pokeweb/nitroSpa";
import { createNarcStore } from "../pokeweb/projectStore";
import { PMC_OVERLAY_ID_PATH } from "../pokeweb/pmcModel";
import { makePaddedRom } from "./fixtures/projectRom";

const zip = new Uint8Array(readFileSync(new URL("../assets/mega/megaAnimationBW2.zip", import.meta.url)));
const files = unzipSync(zip);
const resources = Object.values(MEGA_CONTENT.animation.particles).map(name => files[name]);
const previous = { animationMove: 0x231, revealFrame: 173 };
const oldScript = Uint8Array.of(1, 2, 3, 4);
function narc(bytes: Uint8Array) {
  const archive = new NARC();
  archive.files = [bytes];
  return archive.save();
}
async function existingProject(expanded: boolean) {
  const rom = new NintendoDSRom(makePaddedRom());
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
  const project = await loadProjectFromRomBytes(source, "test.nds", { selectedNarcs: ["battle_animations", "move_animations"] });
  project.narcs.move_spas = createNarcStore("move_spas", "a/0/0/6", 99, new NARC(narc(resources[0])));
  if (expanded) project.patches = { dirtyOverlayIds: [], applied: { moveExpansion: true } };
  return project;
}

afterEach(() => vi.unstubAllGlobals());

describe("BW2 Mega animation", () => {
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

  it("reserves motion tags for the casing slices, paint strokes, highlights and sparks", () => {
    const guided = resources.flatMap(bytes => parseSpaArchive(bytes).resources).flatMap(r => {
      const tag = new DataView(r.rawHeader!.slice().buffer).getUint32(84, true);
      if ((tag >>> 8) !== 0x4d47a1) return [];
      expect(r.emitterLifeFrames).toBe(1);
      expect(r.scaleAnimDir).toBe(1);
      const kind = tag & 255;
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

  it.each([4, 5, 6, 7, 8])("upgrades BW2 runtime v%i and the effect together, preserving the old selection", async version => {
    const project = await existingProject(false);
    const old = project.codeInjection!.megaEvolution!;
    old.version = version;
    old.bw2Animation = { effectId: old.animationMove, revision: version >= 5 ? version - 3 : undefined };
    const runtime = new Uint8Array(readFileSync(new URL("../assets/codeinjection/PokewebMegaW2.dll", import.meta.url)));
    vi.stubGlobal("fetch", async (url: URL) => new Response(String(url).endsWith(".dll") ? runtime.slice() : zip.slice()));
    await installCodeInjectionPatch(project, stageMegaAnimationUpgrade);
    expect(project.codeInjection!.megaEvolution).toMatchObject({
      version: 8, bw2Animation: { revision: animation.revision, previous }
    });
    await installCodeInjectionPatch(project, stageRestoreMegaAnimation);
    expect(project.codeInjection!.megaEvolution).toMatchObject({ version: 8, ...previous });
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
    for (const [kind, count] of [[27, 1], [28, 44], [29, 76], [30, 21], [31, 1], [32, 42], [34, 2]]) {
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
