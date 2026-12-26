import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import profiles from "../assets/codeinjection/guidedParticles.json";
import { orbitDrag } from "../ui/orbitHandles";
import { sha256Hex } from "../nds/sha256";
import { DEFAULT_ORBIT, ORBIT_COUNT, readOrbit, writeOrbit } from "../pokeweb/guidedParticles";
import { createOrbitGuide } from "../pokeweb/guidedParticlePreview";
import { guidedVersion, stageGuidedParticles } from "../pokeweb/guidedParticleRuntime";
import { stageMegaAnimationUpgrade } from "../pokeweb/megaContentModel";
import { copyMoveSpaArchive, exportMoveSpaArchive, updateMoveSpaArchive } from "../pokeweb/moveSpaModel";
import { loadOriginPulse } from "../pokeweb/originPulsePreset";
import type { MoveAnimationBattleEnvironment } from "../pokeweb/moveAnimationBattleEnvironment";
import { compileMoveAnimation, decompileMoveAnimationBytes } from "../pokeweb/moveAnimationModel";
import { buildMoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { parseSpaArchive, serializeSpaArchive } from "../pokeweb/nitroSpa";
import { appendOrbit, emitOrbit, insertOrbit, loadOrbitPreset } from "../pokeweb/orbitPreset";
import type { ProjectState } from "../pokeweb/projectStore";
import { parseRpm } from "../pokeweb/rpm";
import { simulateSplPreview, type SplParticlePose } from "../pokeweb/splEmitterSimulator";

const read = (name: string) => new Uint8Array(readFileSync(new URL("../assets/codeinjection/" + name, import.meta.url)));
const wasm = read("guidedParticles.wasm");
const preset = () => parseSpaArchive(read("orbit.spa"));
const project = { session: { baseRom: "BW2", baseVersion: "W2" }, romInfo: { idCode: "IRDO" } } as ProjectState;
afterEach(() => vi.unstubAllGlobals());

describe("guided particle authoring", () => {
  it.each([["example.invalid", ""], ["localhost", "?okWithAI=false"], ["example.invalid", "?okWithAI=0"]])(
    "gates presets, preview and installation on %s%s while leaving native previews available", async (hostname, search) => {
      vi.stubGlobal("location", { hostname, search });
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      await expect(loadOriginPulse()).rejects.toThrow(/locked/);
      await expect(loadOrbitPreset()).rejects.toThrow(/locked/);
      await expect(stageGuidedParticles(project)).rejects.toThrow(/locked/);
      await expect(stageMegaAnimationUpgrade(project)).rejects.toThrow(/locked/);
      const spa = preset();
      await expect(updateMoveSpaArchive(project, 42, spa)).rejects.toThrow(/locked/);
      const rawFiles = [read("orbit.spa")];
      const donor = { ...project, narcs: { move_spas: { rawFiles } } } as ProjectState;
      await expect(copyMoveSpaArchive(donor, 42, 0)).rejects.toThrow(/locked/);
      await expect(exportMoveSpaArchive(donor, 0)).rejects.toThrow(/locked/);
      expect(rawFiles).toHaveLength(1);
      const preview = (index: number) => buildMoveAnimationPreview(project, 33,
        ["LoadSPA 42", emitOrbit(42, index, "ATTACKER"), "LetCMDsFinish ALL", "TerminateMoveScript"].join("\n"),
        { loadSpaArchive: async () => spa });
      await expect(preview(0)).rejects.toThrow(/locked/);
      expect((await preview(1)).orbitGuide).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    });

  it("projects either handle to the same signed tilt and clamps authored extents", () => {
    expect(orbitDrag(60, -60, 2, "start")).toEqual({ radius: 42, tilt: -45 });
    expect(orbitDrag(-60, 60, 2, "end")).toEqual({ radius: 42, tilt: -45 });
    expect(orbitDrag(500, 0, 1, "start")).toEqual({ radius: 96, tilt: 0 });
    expect(orbitDrag(0, 0, 1, "start").radius).toBe(1);
  });

  it("leaves unrelated resource padding and Mega tags intact", () => {
    const header = new Uint8Array(88).fill(17);
    header.set([3, 0xa1, 0x47, 0x4d], 84);
    const copy = header.slice();
    expect(readOrbit(header)).toBeUndefined();
    writeOrbit(header, undefined);
    expect(header).toEqual(copy);
  });

  it("round-trips signed quarter turns, tilt and easing alongside a native emitter", () => {
    const spa = preset();
    expect(spa.resources[0].orbit).toEqual(DEFAULT_ORBIT);
    expect(spa.resources[1].orbit).toBeUndefined();
    const orbit = { ...DEFAULT_ORBIT, turns: -2.25, width: 24, tilt: -89, start: 1, end: 96, ease: 2 };
    spa.resources[0].orbit = orbit;
    const reloaded = parseSpaArchive(serializeSpaArchive(spa));
    expect(reloaded.resources[0].orbit).toEqual(orbit);
    expect(reloaded.resources[1].scaleAnim).toEqual(spa.resources[1].scaleAnim);
    for (const change of [{ turns: 0.3 }, { start: 0 }, { end: 97 }, { width: 25 }, { ease: 3 }, { tilt: -91 }]) {
      expect(() => writeOrbit(new Uint8Array(88), { ...orbit, ...change })).toThrow(/range/);
    }
  });

  it("appends without reindexing, replacing source motion, or duplicating the brush", () => {
    const spa = preset();
    const native = spa.resources[1];
    spa.resources = [{ ...native, index: 0, textureIndex: 0 }];
    spa.textures = [{ ...spa.textures[1], index: 0 }];
    expect(appendOrbit(spa, preset())).toMatchObject({ index: 1, textureIndex: 1, emissionCount: ORBIT_COUNT });
    expect(appendOrbit(spa, preset()).index).toBe(2);
    const reloaded = parseSpaArchive(serializeSpaArchive(spa));
    expect(reloaded.resources[0].scaleAnim).toEqual(native.scaleAnim);
    expect(reloaded.resources[2].orbit).toEqual(DEFAULT_ORBIT);
    expect(reloaded.resources[2].selfMaintaining).toBe(true);
    expect(reloaded.textures).toHaveLength(2);
  });

  it("retires old guided emitters on save and preserves the native owner's cleanup policy", () => {
    const spa = preset();
    expect(spa.resources[0].selfMaintaining).toBe(true);
    spa.resources.forEach(r => { r.selfMaintaining = false; });
    const saved = parseSpaArchive(serializeSpaArchive(spa));
    expect(saved.resources.map(r => r.selfMaintaining)).toEqual([true, false]);
  });

  it("inserts a native Emit at a unique load and keeps surrounding script text", () => {
    const source = "LoadSPA 42\nWait 8\nLetCMDsFinish ALL\nTerminateMoveScript";
    const script = insertOrbit(source, 42, 2, "ATTACKER");
    expect(script).toBe(source.replace("Wait 8", emitOrbit(42, 2, "ATTACKER") + "\nWait 8"));
    const bytes = compileMoveAnimation(project, 1, script);
    expect(compileMoveAnimation(project, 1, decompileMoveAnimationBytes(bytes))).toEqual(bytes);
    expect(() => insertOrbit(source, 43, 2, "ATTACKER")).toThrow(/insertion point/);
    expect(() => insertOrbit("LoadSPA 42\n" + source, 42, 2, "DEFENDER")).toThrow(/insertion point/);
  });

  it("keeps ordinary moves sharing a tagged archive on the native preview path", async () => {
    const spa = preset();
    const script = ["LoadSPA 42", emitOrbit(42, 1, "ATTACKER"), "LetCMDsFinish ALL", "TerminateMoveScript"].join("\n");
    const preview = await buildMoveAnimationPreview(project, 33, script, { loadSpaArchive: async () => spa });
    expect(preview.orbitGuide).toBeUndefined();
    expect(simulateSplPreview(preview, 3).length).toBeGreaterThan(0);
  });

  it("matches the first native particle with a fixed-point battle view", () => {
    const guide = createOrbitGuide(new WebAssembly.Module(wasm));
    const poses = Array.from({ length: ORBIT_COUNT }, () => ({} as SplParticlePose));
    const view = [3820, -319, 1444, 0, 4000, 884, -1479, -824, 3730];
    expect(guide(DEFAULT_ORBIT, 1, 1, 56, view, poses)).toBe(true);
    const p = poses[0];
    expect(p.position.map(x => x * 4096)).toEqual([14195, 2375, -6060]);
    expect([Math.round(p.rotation * 32768 / Math.PI), p.baseScale * 4096, p.animScale * 4096, p.baseAlpha * 31])
      .toEqual([50790, 1538, 1241, 6]);
    expect(guide(DEFAULT_ORBIT, 1, 57, 56, view, poses)).toBe(false);
  });

  it("seeks both directions and reflects edits on a paused frame in a regular move", async () => {
    const spa = preset();
    const ring = spa.resources[0];
    ring.startDelayFrames = 4;
    ring.particleLifeFrames = 80;
    const fetchModule = vi.fn(async () => new Response(wasm));
    vi.stubGlobal("fetch", fetchModule);
    const script = ["LoadSPA 42", emitOrbit(42, 0, "DEFENDER"), "Wait 14", emitOrbit(42, 1, "DEFENDER"),
      "LetCMDsFinish ALL", "TerminateMoveScript"].join("\n");
    const preview = await buildMoveAnimationPreview(project, 33, script, { loadSpaArchive: async () => spa });
    expect(fetchModule).toHaveBeenCalledOnce();
    expect(preview.frameCount).toBeGreaterThanOrEqual(84);
    preview.battleEnvironment = { swappedSides: false } as MoveAnimationBattleEnvironment;
    expect(simulateSplPreview(preview, 3)).toHaveLength(0);
    const first = simulateSplPreview(preview, 4);
    expect(first).toHaveLength(ORBIT_COUNT);
    expect(simulateSplPreview(preview, 20).some(p => p.resourceIndex === 1)).toBe(true);
    expect(simulateSplPreview(preview, 83)).toHaveLength(ORBIT_COUNT);
    expect(simulateSplPreview(preview, 84)).toHaveLength(0);
    expect(simulateSplPreview(preview, 4)).toEqual(first);
    ring.orbit!.tilt = 48;
    const updated = simulateSplPreview(preview, 4);
    expect(updated[0].position).not.toEqual(first[0].position);
    preview.battleEnvironment.swappedSides = true;
    expect(simulateSplPreview(preview, 4)[0].position).not.toEqual(updated[0].position);
  });

  it("ships matching runtime hashes and one draw relocation on each supported version", () => {
    expect(guidedVersion(project)).toBe("W2");
    expect(guidedVersion({ ...project, romInfo: { ...project.romInfo!, idCode: "IREO" } })).toBeUndefined();
    for (const profile of Object.values(profiles)) {
      const dll = read(profile.fileName);
      expect(sha256Hex(dll)).toBe(profile.sha256);
      const rpm = parseRpm(dll, { allowedMagics: ["DLXF"] });
      const hooks = rpm.relocations.filter(r => r.target.module === "ARM9");
      expect(hooks.map(r => r.target.address & ~1)).toEqual([profile.site]);
    }
  });

  it("allows an opted-in hosted session and rechecks access before reusing the controller", async () => {
    const location = { hostname: "example.invalid", search: "?okWithAI=true" };
    vi.stubGlobal("location", location);
    vi.stubGlobal("fetch", async (url: URL) => new Response(String(url).endsWith(".wasm") ? wasm : read("orbit.spa")));
    const spa = await loadOrbitPreset();
    const preview = () => buildMoveAnimationPreview(project, 33,
      ["LoadSPA 42", emitOrbit(42, 0, "ATTACKER"), "LetCMDsFinish ALL", "TerminateMoveScript"].join("\n"),
      { loadSpaArchive: async () => spa });
    expect((await preview()).orbitGuide).toBeDefined();
    location.search = "?okWithAI=0";
    await expect(preview()).rejects.toThrow(/locked/);
  });
});
