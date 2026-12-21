import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodePng } from "../customUi/assets";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadTrainerClassBattleMusic } from "../pokeweb/trainerClassBattleMusic";
import { locateTrainerBattleMusicTable } from "../pokeweb/trainerBattleMusicModel";
import { exportVsPng, importVsPng, readVsTexture, saveVsTexture, vsImage } from "../pokeweb/vsBannerArt";
import { duplicateBanner, installVsBanners, loadVsBanners, setClassBanner, setTrainerBanner } from "../pokeweb/vsBanners";
import { BW2_EFFECTS, validVsTable } from "../pokeweb/vsTransitions";
import { vsBackgroundSources, loadVsScenes, vsScene, importVsBackground, vsScrollSpeeds, updateVsScroll, saveVsBackground } from "../pokeweb/vsBackground";
import { renderVsFrame, vsCaptions } from "../pokeweb/vsPreview";
import { romFixtureExists } from "./romFixtures";

afterEach(() => vi.unstubAllGlobals());

describe("VS banners", () => {
  it("reserves transparent index zero, including for opaque black, and pads a strip", () => {
    const pixels = new Uint8ClampedArray(128 * 64 * 4);
    pixels.set([0, 0, 0, 255, 255, 0, 0, 255, 100, 0, 255, 0]);
    const texture = importVsPng(encodePng({ width: 128, height: 64, pixels }));
    expect([...texture.pixels.slice(0, 3)]).toEqual([1, 2, 0]);
    expect(texture.pixels[8192]).toBe(0);
    expect(vsImage(importVsPng(exportVsPng(texture))).pixels).toEqual(vsImage(texture).pixels);
    const wide = encodePng({ width: 4, height: 2, pixels: new Uint8ClampedArray(32).fill(255) });
    const square = encodePng({ width: 2, height: 2, pixels: new Uint8ClampedArray(16).fill(255) });
    expect(importVsPng(wide).pixels[8192]).toBe(0);
    expect(importVsPng(square).pixels[16383]).toBe(1);
    expect(importVsPng(wide, 128).pixels[16383]).toBe(1);
    expect(importVsPng(square, 64).pixels[8192]).toBe(0);
  });

  it("rejects unknown transitions and edits to inactive lookup rows", () => {
    const bytes = Uint8Array.from(BW2_EFFECTS);
    bytes[0] = 31;
    expect(validVsTable(bytes, 0, BW2_EFFECTS)).toBe(true);
    bytes[0] = 255;
    expect(validVsTable(bytes, 0, BW2_EFFECTS)).toBe(false);
    bytes[0] = 5;
    bytes[28] = 10;
    expect(validVsTable(bytes, 0, BW2_EFFECTS)).toBe(false);
  });

  for (const game of ["black", "white", "black2", "white2"]) {
    const url = new URL(`../../../clean${game}.nds`, import.meta.url);
    it.skipIf(!romFixtureExists(url))(`${game} round trips art and independent trainer and class assignments`, async () => {
      vi.stubGlobal("fetch", async (asset: URL) => new Response(new Uint8Array(readFileSync(asset))));
      const p = await loadProjectFromRomBytes(new Uint8Array(readFileSync(url)), game + ".nds");
      let m = await loadVsBanners(p);
      for (const art of m.art) expect(readVsTexture(m, art).pixels.length).toBe(16384);
      const old = m.archive.files.map(f => f.slice());
      const before = m.rom.loadArm9Overlays([m.overlay]).get(m.overlay)!;
      const overlay = { overlayId: m.overlay, ramAddress: before.ramAddress, data: before.data };
      const music = locateTrainerBattleMusicTable(p, overlay);
      setClassBanner(p, m, 0, 12);
      expect(locateTrainerBattleMusicTable(p, { ...overlay, data: p.overlays[m.overlay]! })).toEqual(music);
      if (m.sequel) expect(loadTrainerClassBattleMusic(p, m.rom)).toBeDefined();
      expect(() => setTrainerBanner(p, m, 1, 12)).toThrow();
      await installVsBanners(p);
      m = await loadVsBanners(p);
      const copy = duplicateBanner(p, m, m.art[3]);
      const texture = readVsTexture(m, copy);
      texture.pixels[0] = 9;
      texture.colors[9] = 12345;
      saveVsTexture(p, m, copy, texture);
      setTrainerBanner(p, m, 1, copy.effect);
      setTrainerBanner(p, m, 2, 5);
      setTrainerBanner(p, m, 3, 10);
      setTrainerBanner(p, m, 3, 0);
      const scenes = loadVsScenes(p, m);
      const clay = m.art.find(a => a.name === "Clay")!;
      const scene = vsScene(scenes, clay);
      expect(vsScrollSpeeds(scenes, scene)).toEqual([-8, 8]);
      const [layer, player] = scene.backgrounds;
      const sources = vsBackgroundSources(scenes, layer);
      expect(sources.size > 0).toBe(m.sequel);
      for (const source of sources.values()) expect(source.label).toBe(layer.label);
      const elite = m.art.find(a => a.name === "Shauntal")!;
      const streaks = vsScene(scenes, elite).backgrounds[0];
      const translucent = importVsBackground({ width: 1, height: 1, pixels: new Uint8ClampedArray([255, 0, 0, 128]) }, streaks);
      expect(translucent.alpha?.[0]).toBe(146);
      saveVsBackground(p, scenes, streaks, translucent);
      expect(layer.label).toBe("Opponent");
      expect(player.label).toBe("Player");
      const captions = { ...vsCaptions(scenes.font, "AA", "Clay"), trwb_face001: vsImage(readVsTexture(m, clay)) };
      const first = renderVsFrame(scene, 54, captions);
      const second = renderVsFrame(scene, 55, captions);
      expect(first.pixels.some((v, i) => v !== second.pixels[i])).toBe(true);
      const bg = importVsBackground({ width: 1, height: 1, pixels: new Uint8ClampedArray([0, 255, 0, 255]) }, layer);
      const preview = renderVsFrame(scene, 54, { ...captions, [layer.name]: vsImage(bg) });
      const sample = (256 * 60 + 253) * 4;
      expect([...preview.pixels.slice(sample, sample + 4)]).toEqual([0, 255, 0, 255]);
      saveVsBackground(p, scenes, layer, bg, updateVsScroll(scenes, [4, 0]));
      const output = await exportModifiedRom(p);
      const reopened = await loadProjectFromRomBytes(output, game + ".nds");
      const next = await loadVsBanners(reopened);
      const restored = loadVsScenes(reopened, next);
      const scene2 = vsScene(restored, clay);
      expect(vsScrollSpeeds(restored, scene2)).toEqual([4, 0]);
      expect(vsScene(restored, elite).backgrounds[0].texture).toEqual(translucent);
      expect(scene2.backgrounds[0].texture).toEqual(bg);
      expect(scene2.backgrounds[1].texture).toEqual(player.texture);
      for (const a of next.art.filter(a => a.effect)) {
        const stock = vsScene(restored, a);
        expect(stock.backgrounds.length).toBeGreaterThan(0);
        expect(renderVsFrame(stock, 54, {}).pixels.some(v => v > 0)).toBe(true);
      }
      expect(next.rows[0].effect).toBe(12);
      expect(next.overrides).toEqual(new Map([[1, 101], [2, 5]]));
      expect(next.archive.files.slice(0, old.length)).toEqual(old);
      expect(readVsTexture(next, next.art.at(-1)!)).toEqual(texture);
    }, 60000);
  }
});
